/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The loop that feeds the scene and sends a step to the HUD and the panel. The feed's runtime
// holds the core's wave analysis (frames with the sample window) while the scene shows (the
// loop's own watch of the canvas opens it when the scene shows and lets it go once the scene has
// been off show for the core's grace; unmounting lets it go at once), steps the feed's modules at
// each draw (features, the conductor, the cues, the history, the scope), sends the result as a
// `step` on `vg.steps`, moves the rig (the clock, the uniforms, the camera) and draws the layers
// under the budget. Without a GPU
// scene (neither WebGPU nor WebGL2 gives a context) the scene is a still of the valley with a
// quiet line, the feed goes on at the Still pace and the HUD and the dash work.
//
//   createFeed({ place, force, memory })  the feed's runtime without a page: `hello`, `push`,
//                         `capture`, `step` (`place` forces the scope's placement; `force` is the
//                         address's VJ words and `memory` the VJ's, see vj/conductor.js); its step
//                         steps the live VJ after the director and returns its `V` as `vj`
//   createHoldGuard()     the guard of the held draws: `skip(held, seconds)` is true for a draw to
//                         skip (a held picture), never for more than 4 draws in a row, almost never past 100 ms
//   wireScene(vg, seams)  the scene's wire; returns `{ driver }` (`tier`, `frame`, `pixels`,
//                         `perf`, `forceDrawMs`); `seams` hands the checks their own `createGpu`,
//                         `makeLayers`, `clock` (ms) and `decodeCover(url)` (32x32 RGBA bytes
//                         or null), `vjAsked` (the address's VJ words), `wall()` (the wall clock's ms, the
//                         VJ memory's), `storage` (its store) and `memory` (its memory)

import { computerOf } from '../../core/path-words.js';
import { BANDS, VizModel, posBand } from '../../core/viz-model.js';
import { createBudget, paceUnder } from './budget.js';
import { CueTracker } from './cues.js';
import { createDirector, seedOf } from './director.js';
import { Features, isSilent } from './features.js';
import {
  createGpu as realCreateGpu, disposeAfterFrames, loadThree, tierWords,
} from './gpu.js';
import { History } from './history.js';
import { createLayers, needsBuild } from './layers.js';
import { levelOf } from './layers/light-rig.js'; // 0.41.0 4.2 hook
import { DIP_IN_S, FRAME_JOURNEYS, FRAME_WARPS, createVj } from './vj/conductor.js'; // 0.43.0 1.1 hook
import { HEAVY, createV, neutral } from './vj/state.js';
import { JOURNEYS, createJourneyCam } from './vj/journey.js'; // 0.43.0 2.1 hook
import { createMemory } from './vj/memory.js';
import { createTimewarp } from './vj/timewarp.js';
import { flashLength, holdOf } from './tsl/hits.js';
import { createRig, keepFrame, motionOf, paceOf } from './motion.js';
import { PALETTES, forcedPalette, fromCover, palette as paletteOf } from './palette.js'; // 0.46.0 2.2 hook
import { createPointer, listen } from './pointer.js';
import { preview } from './preview.js';
import { pickTier } from './tier-probe.js';
import { ASKED, forcedRungs } from './debug.js';
import { slowStartOn } from './states.js'; // 0.46.0 5.2 hook
import { fixtureView } from './scope-fixture.js';
import { Scope, placementFor, placementOf } from './scope.js';
import { noteDrawMs, stillSpan } from './worlds/tunnel-sponge.js'; // 0.46.0 4.1 hook

/** The longest a world's change waits for the world made ahead to finish compiling, seconds (a bar). */
const HOLD_CAP_S = 2; // 0.44.0 1.4 hook

/** The wait of a world's change for the world made ahead: `wait(compiling, seconds)` is true while `compiling` and the wait is
 * under `capS` seconds old; past the cap it is false once (the change goes) and the next wait starts over. */
export function createBuildHold(capS = HOLD_CAP_S) { // 0.44.0 1.4 hook
  let since = null;
  return {
    /** Whether a change is waiting now. */
    get active() { return since !== null; },
    wait(compiling, seconds) {
      if (!compiling) {
        since = null;
        return false;
      }
      since ??= seconds;
      if (seconds - since >= capS) {
        since = null;
        return false;
      }
      return true;
    },
  };
}

/** The side of the square a cover is drawn into for its palette. */
const COVER_SIZE = 32;

/** The longest side, px, of the cover's copy for the cover lens. */
const COVER_KEEP = 512;

/** The spectrum's log bins (the audio buffers' second block). */
const BINS = 64;

/** The shortest pace the loop waits on a timer for, ms (core/lifecycle.js). */
const SLOW_PACE = 100;
/** A draw gap over this many seconds counts as the page being away, whatever the visibility signals said. */
const AWAY_S = 5;

/** The pace of the feed with no GPU scene, ms: the Still pace. */
const STILL_PACE = 1000;

/** How long the music must be silent before the scene counts as idle, seconds. */
const SILENT_FOR = 2;

/** How often the Motion level is read from the prefs again, ms of the page's clock. */
const MOTION_READ_MS = 500;

/** Every how many draws the GPU time is asked for (the tier that has one). */
const GPU_MS_EVERY = 8;
/** How long a GPU time stands as the last reading, ms: a reading that stopped coming (every query
 * disjoint, a readback rejected) is not evidence. */
const GPU_MS_FRESH = 2000;

/** The small target a readback is made into: statistics, never a picture. */
const READ = Object.freeze({ w: 160, h: 100 });

/** How long a still waits for the SMAA pass to be ready (ms), and how often it looks. */
const SMAA_WAIT_MS = 60000;
const SMAA_POLL_MS = 50;

/** The steps the readback frame of a seed runs from rest to its time, per second. */
/** A forced transition's still repeats it: the transition, then this many seconds of the plain scene (`journey:<kind>`, `warp:dip`). */
const STILL_REST_S = 1; // 0.46.0 2.6 hook
const FRAME_STEPS_PER_S = 30;

/** The most draws a held picture may skip in a row, and the longest it may stay held, seconds. */
const HOLD_DRAWS = 4;
const HOLD_S = 0.1;
/** The intervals the hold guard looks back over, and the factor it widens the longest of them by. */
const HOLD_RECENT = 6;
const HOLD_MARGIN = 1.3;

/** How often the VJ's memory is saved, seconds of the page's clock. */
const MEMORY_SAVE_S = 60;

/** What the budget affords the VJ when the feed is run without one. */
const AFFORD_ALL = Object.freeze({ drift: 1, vjfx: true, wfx: true });

/** The quiet line of a canvas that has no GPU scene. */
export const NO_GPU_WORDS = 'This theme needs WebGPU or WebGL2';

/** The quiet line of a scene whose GPU device or context was lost, once it no longer comes back by itself. */
export const RESET_WORDS = 'The browser reset its graphics. Reload the page to get the scene back.';

/** The same while it does. */
export const RETURN_WORDS = 'The browser reset its graphics. The scene comes back by itself.';

/** The waits before a scene that lost its GPU is mounted anew, ms (after two losses in a row Chromium
 * gives an address no graphics for over a minute), and how often a page that is hidden or covered then is looked at again. */
export const RETURN_MS = Object.freeze([3000, 30000, 120000]);
const RETURN_LOOK_MS = 1000;

/** How long a scene draws before a loss counts as a first one again, seconds: a scene that brings the
 * graphics down itself comes back three times and no more. */
const HEALED_S = 3600;

/** The returns made since a scene last drew that long: they outlast a remount. */
const returns = { made: 0 };

/** The tab's word that its graphics were lost, so that a reload finding none says why. */
const LOST_KEY = 'svolder-vg-lost';

/** The 64 log bins of the spectrum from the two sides' 240 smoothed bands (the larger side, the
 * bin's mean over the bands it spans). */
export function spectrumOf(left, right, out = new Float32Array(BINS)) {
  for (let j = 0; j < BINS; j++) {
    const lo = posBand(j, BINS);
    const hi = Math.max(lo, posBand(j + 1, BINS) - (j + 1 < BINS ? 1 : 0));
    let sum = 0;
    for (let i = lo; i <= hi; i++) sum += Math.max(left[i], right[i]);
    out[j] = sum / (hi - lo + 1);
  }
  return out;
}

/**
 * The guard of the draws a held picture skips (vj/state.js `V.hold`, tsl/hits.js `holdOf`): the canvas
 * keeps its last picture for the skipped ones. `skip(held, seconds)` at each draw (the draw's time in
 * seconds): true when the draw is to be skipped. A draw is forced once 4 have been skipped in a row,
 * or when skipping this one would let the next land more than 100 ms after the last one drawn. The
 * next one is predicted as the longest of the last few intervals times `HOLD_MARGIN` (a loop that
 * jitters by 30 % almost never passes the 100 ms), so a hold that sticks never freezes the page.
 */
export function createHoldGuard() {
  const recent = new Float64Array(HOLD_RECENT);
  let count = 0;
  let skipped = 0;
  let drawnAt = null;
  let lastAt = null;
  return {
    skip(held, seconds) {
      drawnAt ??= seconds;
      if (lastAt !== null) recent[count++ % HOLD_RECENT] = seconds - lastAt;
      lastAt = seconds;
      let interval = 0;
      for (let i = 0; i < recent.length && i < count; i++) if (recent[i] > interval) interval = recent[i];
      if (held && skipped < HOLD_DRAWS && seconds - drawnAt + interval * HOLD_MARGIN <= HOLD_S + 1e-6) {
        skipped++;
        return true;
      }
      skipped = 0;
      drawnAt = seconds;
      return false;
    },
  };
}

/** What of the budget's VJ rungs (budget.js) drew a frame, into `out` (`{ drift, vjfx, wfx, lenses }`): a drift
 * held, a heavy moment, a frame warp or a frame journey, the world's own effects (`layers.worldEffects`), the lenses drawn at once
 * (`layers.lensesDrawn`). A step back up into one of those rungs counts only such frames. */
export function drewOf(V, layers, out) {
  out.drift = V?.drift?.on === true;
  out.vjfx = HEAVY.includes(V?.moment?.kind) || FRAME_WARPS.includes(V?.warp?.kind) || FRAME_JOURNEYS.includes(V?.journey?.kind) || (V?.hit?.kind === 'camflash' && V.hit.hold === true); // 0.44.0 5.1 hook (camflash's frozen frame)
  out.wfx = layers?.worldEffects === true;
  out.lenses = layers?.lensesDrawn ?? 0;
  return out;
}

/** The feed's runtime: the modules of the feed over the analysis' frames, with no page. `world` is the kind the
 * address's `world:<kind>` shows for every seed (the VJ then chooses its world changes among that kind). */
export function createFeed({
  place = null, force = null, memory = createMemory(), world = null,
} = {}) {
  const model = new VizModel();
  const features = new Features();
  const director = createDirector();
  const vj = createVj({ force, memory, world });
  let vjSeed = null;
  // the VJ's step input, rewritten in place each step (with the one `jump` closure)
  const vjIn = {
    director: null, values: null, events: null, level: 1, afford: null, wallMs: 0, gapS: 0, // 0.43.0 1.6 hook
    slowStart: null, // 0.46.0 5.2 hook
    cover: false, // 0.44.0 1.5 hook (a drawable cover is in hand)
    centre: ASKED?.centre ?? null, // 0.44.0 3.1 hook (the debug word's centre kind: the VJ cues no swap)
    jump: (index, cover, kind) => director.jump?.(index, cover, vjIn.events, kind), // 0.43.0 1.2 hook, 2.1 kind
  };
  const tracker = new CueTracker();
  const history = new History();
  const bins = new Float32Array(BINS);
  const scope = new Scope();
  // what the feed hands the layers each frame, rewritten in place (nothing is allocated a frame)
  const scopeOut = { traces: null, gain: 1, live: false, blind: false, level: 0 };
  let capture = null;
  let silent = true;
  let windowless = false; // a frame came with no sample window: a guest's, or an older daemon's
  let trackKey = null;
  let pair = PALETTES[0];
  let text = { title: '', artist: '' };

  return {
    model,
    features,
    director,
    vj,
    memory,
    tracker,
    history,

    /** The stream said it was `daemonNowMs` on the daemon's clock when the page's read `pageMs`. */
    hello(daemonNowMs, pageMs) {
      model.hello(daemonNowMs, pageMs);
    },

    /** A `frame` event's text read at page time `pageMs`. */
    push(text, pageMs) {
      model.push(text, pageMs);
    },

    /** A `hello` or `capture` event as the stream sends it (`{ capture, sink, why }`, `capture`
     * being `starting`, `running` or `unavailable`), kept as `{ state, sink, why }`; anything but
     * running empties the curves. */
    capture(data) {
      capture = data ? { state: data.capture, sink: data.sink ?? null, why: data.why ?? null } : null;
      if (capture?.state !== 'running') model.clear();
    },

    /** The cover of the track on show, as 32x32 RGBA bytes: the palette's pair from it, or the
     * track's seeded pair for none (no cover, one that is gone, or a grey one). */
    cover(pixels, copy = null) {
      pair = forcedPalette(ASKED?.pal, trackKey) ?? paletteOf(pixels, text); // 0.46.0 2.2 hook
      // the cover lens is offered only for a cover with colour in it and a copy to draw
      vjIn.cover = Boolean(copy) && fromCover(pixels) !== null;
    },

    /** Back to nothing: the stream is let go. */
    release() {
      capture = null;
      model.clear();
    },

    get running() { return capture?.state === 'running'; },
    get captured() { return capture; },

    /**
     * One step of `dt` seconds at page time `pageMs` over `page` (the core's page model); `changed`
     * (the path changes the sound), `side` (whose volume is shown) and `nowMs` (the daemon's clock
     * for the signal's age) come from the wire. Returns what the layers, the HUD and the panel
     * read.
     */
    step(dt, pageMs, {
      far = false, // whether the flight's depth is to start over in the next change's black
      page, changed = false, side = 'device', nowMs = null, level = 1, afford = AFFORD_ALL, wallMs = 0, gapS = 0, holdBuild = false, slowStart = null, // 0.44.0 1.4 hook
    }) {
      const running = capture?.state === 'running';
      const { frame } = model.step(pageMs);
      const seen = running ? frame : null;
      if (seen) {
        features.observe(seen);
        silent = isSilent(seen);
        spectrumOf(model.left, model.right, bins);
        if (!model.wave) windowless = true;
      } else if (!running) {
        silent = true;
      }
      const cues = tracker.update(page, {
        dt, silent, changed, side, nowMs,
      });
      features.step(dt, { gate: cues.pause ? 0 : 1, mute: cues.mute });

      // a new track reseeds through the fade (the first one is the scene's start: no fade)
      const track = page?.host?.track;
      const title = track?.headline ?? '';
      const key = track ? `${title}\u0000${track.artist ?? ''}` : '';
      if (key !== trackKey) {
        const first = trackKey === null;
        trackKey = key;
        text = { title, artist: track?.artist };
        pair = forcedPalette(ASKED?.pal, key) ?? paletteOf(null, text); // 0.46.0 2.2 hook
        if (first) director.state.seed = seedOf(title, track?.artist);
        else director.track(title, track?.artist);
      }
      const events = director.step(dt, {
        frame: seen,
        raw: features.raw,
        values: features.values,
        now: pageMs,
        offsetMs: model.offsetMs ?? 0,
        mute: cues.mute,
        pause: cues.pause,
      });
      // the live VJ, right after the director: a new seed reseeds it; `vj:off` leaves it neutral
      if (director.state.seed !== vjSeed) {
        vjSeed = director.state.seed;
        vj.reseed(vjSeed, director.state.worldKind); // 0.43.0 2.1 hook
      }
      if (!force?.off) {
        vjIn.director = director.state;
        vjIn.values = features.values;
        vjIn.events = events;
        vjIn.level = level;
        vjIn.afford = afford;
        vjIn.wallMs = wallMs;
        vjIn.gapS = gapS; // 0.43.0 1.6 hook
        vjIn.slowStart = slowStart; // 0.46.0 5.2 hook
        vjIn.holdBuild = holdBuild; // 0.44.0 1.4 hook
        vjIn.far = far;
        vj.step(dt, vjIn);
      }
      history.push(features.values, dt);
      scope.step(dt, running ? model.wave : null, director.state.time);
      scopeOut.traces = scope.traces();
      scopeOut.gain = scope.gain;
      scopeOut.live = scope.live;
      scopeOut.blind = windowless && !scope.seen;
      scopeOut.level = features.values.loud;
      return {
        t: director.state.time,
        dt,
        running,
        silent,
        features: { ...features.values },
        raw: { ...features.raw },
        cues,
        section: director.state.section,
        events,
        director: director.state,
        vj: vj.V,
        history,
        palette: pair,
        seed: director.state.seed,
        bands: { left: model.left, right: model.right },
        bins,
        scope: scopeOut,
        placement: place ?? placementFor(director.state.scope, scopeOut.blind),
      };
    },
  };
}

/** The page's `localStorage`, or null where reading it throws or there is none. */
function storageOf(win) {
  try {
    return win?.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The size `[w, h]` a cover of `w` by `h` px is kept at for the cover lens: its long side at most `COVER_KEEP`,
 * the shape unchanged, never larger than the picture. */
export function coverSize(w, h) {
  const long = Math.max(w, h);
  if (!(long > 0)) return [0, 0];
  const k = Math.min(1, COVER_KEEP / long);
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

/** The cover at `url` as `{ pixels, copy }`: `pixels` the bytes (RGBA) of a 32x32 canvas it is drawn into, `copy` a canvas of
 * it at `coverSize` (a 4000 px picture is drawn down once, not kept); null when it does not load or the canvas cannot be read. */
export function decodeImage(win, doc, url) {
  return new Promise((resolve) => {
    const image = new win.Image();
    image.onload = () => {
      try {
        const canvas = doc.createElement('canvas');
        canvas.width = COVER_SIZE;
        canvas.height = COVER_SIZE;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(image, 0, 0, COVER_SIZE, COVER_SIZE);
        const pixels = ctx.getImageData(0, 0, COVER_SIZE, COVER_SIZE).data;
        // the copy has a try of its own: a copy that cannot be made leaves the palette alone
        let copy = null;
        try {
          const [w, h] = coverSize(image.naturalWidth, image.naturalHeight);
          if (w > 0) {
            copy = doc.createElement('canvas');
            copy.width = w;
            copy.height = h;
            const kept = copy.getContext('2d');
            kept.imageSmoothingQuality = 'medium';
            kept.drawImage(image, 0, 0, w, h);
          }
        } catch {
          copy = null;
        }
        resolve({ pixels, copy });
      } catch {
        resolve(null);
      }
    };
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

/** The VJ's state for the readout: the part, the tension, the kinds in force, the drift, the tokens and
 * the level (null before the first step). */
function vjView(V, memory) {
  if (!V) return null;
  return {
    part: V.part,
    tension: V.tension,
    moment: V.moment.kind,
    hit: V.hit.kind,
    warp: V.warp.kind,
    journey: V.journey.kind, // 0.43.0 2.1 hook
    drift: V.drift.on,
    hold: V.hold,
    drain: V.drain,
    tokens: V.tokens,
    level: V.level,
    memory: memory.size(),
  };
}

/** What a draw hands the layers: the budget's levels (budget.js) and whether the draws are
 * capped, written into `into` (one object a scene, not one a draw); `forced` (debug.js `forcedRungs`) keeps
 * the VJ rungs a forced word asks for on, whatever the ladder has shed. */
export function budgetView(budget, into = {}, forced = null) {
  Object.assign(into, budget.levels);
  into.capped = budget.capped;
  into.smaaable = budget.smaaable; // 0.46.0 2.3 hook (the SMAA pass is loaded where the tier may use it)
  into.step = budget.step; // 0.46.0 5.1 hook (the cover lens's reflection is off at the ladder's last step)
  into.steps = budget.steps; // 0.46.0 5.1 hook
  if (forced?.drift) into.drift = 1;
  if (forced?.vjfx) into.vjfx = true;
  if (forced?.wfx) into.wfx = true;
  return into;
}

/**
 * Wire the scene in `vg.page` (its `#vg-scene`) to `vg.core`. Returns `{ driver, loop }`. `seams`
 * (the checks') replaces the renderer's and the layers' makers.
 */
export function wireScene(vg, {
  createGpu = realCreateGpu, makeLayers = createLayers, clock = () => globalThis.performance.now(),
  decodeCover = null, camera = ASKED?.camera ?? null, vjAsked = ASKED?.vj ?? null,
  wall = () => globalThis.performance.timeOrigin + globalThis.performance.now(), storage = undefined,
  memory: memorySeam = null,
} = {}) {
  const { core, page, signal } = vg;
  const doc = page.ownerDocument;
  const win = doc.defaultView;
  const canvas = page.querySelector('#vg-scene');
  // a placement the address forces (`?vg-debug=scope-ring`), for checks and look runs
  const place = ASKED?.scope ?? null;
  // 0.43.0 1.1 hook: the live VJ's debug words reach its conductor; its memory persists in the page's
  // storage (none for `memory:off`); the wall clock is the memory's alone
  const store = vjAsked?.memoryOff ? null : (storage !== undefined ? storage : storageOf(win));
  const memory = memorySeam ?? createMemory({ store });
  const feed = createFeed({
    place, force: vjAsked, memory, world: ASKED?.world ?? null,
  });
  // the VJ rungs a forced word keeps on (a look run shows what it forces)
  const forced = forcedRungs({ vj: vjAsked, world: ASKED?.world ?? null });
  // the conductor's own picks keep the ladder's word, except a forced drift (`moment:drift` or `warp:drift`):
  // it also lifts the conductor's drift allowance, so the forced drift can start whatever the ladder shed
  const forcedDrift = forced?.drift ? Object.freeze({ drift: true }) : null;
  const affordInto = {};
  const timewarp = createTimewarp();
  const journeyCam = createJourneyCam(); // 0.43.0 2.1 hook: the camera through a journey's switch
  const warpIn = {
    cam: null, u: null, t: 0, V: null, events: null, director: null, terrain: undefined, gapS: 0, // 0.43.0 1.6 hook
    subjects: null, // 0.43.0 L2.1 hook
  };
  // the bullet's subjects (the timewarp's `pickPivot`), filled in place each step
  const subjects = {
    hero: {
      x: 0, y: 0, z: 0, hs: 0,
    },
    lights: null,
    beacons: null,
  };
  const holdGuard = createHoldGuard();
  // 0.41.0 3.2 hook: the camera's debug words (`?vg-debug=shot:orbit,cut:1`) reach the rig
  const rig = createRig({ seed: 0, force: camera });
  const coarse = Boolean(win?.matchMedia?.('(pointer: coarse)').matches);
  const kept = core.prefs?.get?.('tier', null);
  const detailPref = () => core.prefs?.get?.('detail', 'auto');
  // the kept tier applies once the renderer says which GPU it is (`budget.device`)
  const budget = createBudget({
    coarse, start: kept, detail: detailPref(), device: null,
  });
  const decode = decodeCover ?? ((url) => decodeImage(win, doc, url));

  const run = {
    gpu: null,
    layers: null,
    tier: null,
    target: null,
    holder: null,
    css: { width: 1, height: 1, density: 1 },
    motion: 'full', motionAt: -Infinity, motionWas: 'full', gpuMs: null, still: null,
    slowStart: { on: false, word: ASKED?.slowstart ?? null }, // 0.46.0 5.2 hook (the option and the debug word; read at the Motion poll)
    // the scene's draw count and the steps sent
    draws: 0,
    sent: 0,
    lastMs: null,
    pace: 0,
    asked: 0,
    quietSince: null,
    drawnAt: 0,
    gapS: 0,
    away: false, // the page was hidden or paused since the last draw
    carried: [], // the events of the draws a held picture skipped, for the next painted one
    offeredAt: 0,
    owed: 0,
    built: false, // this draw rebuilt the layers (a world or seed change)
    ownS: 0, // seconds the last draw spent on that rebuild, left out of the next step's dt
    keptStep: -1,
    keptFps: 0,
    // the scene's last drawn seed (a draw on which it changes is not sampled by the budget), the
    // memory's last save, and what the layers are handed (the timewarp's camera, uniforms, time)
    paintedSeed: null, savedAt: null, warped: null, hold: createBuildHold(), // 0.44.0 1.4 hook
    gpuAt: 0, gpuReadAt: -Infinity, gpuEpoch: 0, gpuPending: false, rigSeed: 0, last: null, coverKey: null,
    coverCanvas: null, coverFor: null, coverBound: null, // 0.44.0 1.5 hook (the cover lens's copy and where it is bound)
    // the load's stamps (ms of the page's clock): the wire's start, the vendored files in, the
    // renderer up, the layers built, the first update's time (the land cache's first fill), the
    // materials compiled, and the first two draws' update and draw times
    load: {
      start: clock(), three: null, gpu: null, layers: null, update: null, compiled: null, first: null,
      second: null,
    },
    // the first frame's compile: null before it, false while it runs, true once done
    compiled: null,
    nextWorld: null, // the VJ's last `vj-prepare`, until the layers take it
    // the tiers measured on this visit (tier-probe.js), or null
    pick: null,
    // the budget's levels as the layers read them, refilled each draw
    view: {},
    // what of the budget's VJ rungs drew the last frame (drewOf)
    drew: {
      drift: false, vjfx: false, wfx: false, lenses: 0,
    },
  };

  // the pointer on the scene canvas: the mouse's follow, the drag's swing and the click's flood. Live
  // input of the loop's steps only; a still or a frame of a seed never sees it.
  const pointer = createPointer({
    now: clock,
    motion: () => run.motion,
    size: () => canvas.getBoundingClientRect(),
  });
  listen(canvas, pointer, signal);

  // the VJ's memory: loaded at the mount, saved every 60 s of the page's clock (the first save a minute
  // after the first tick), on unmount, on pagehide and when the page turns hidden (a phone skips
  // pagehide); `memory:off` neither loads nor saves
  const persist = !vjAsked?.memoryOff;
  const saveMemory = () => { if (persist) memory.save(); };
  if (persist) memory.load();
  win?.addEventListener?.('pagehide', saveMemory, { signal });
  doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'hidden') saveMemory(); }, { signal });

  vg.steps.addEventListener('explore', (e) => feed.director.explore(e.detail.kind, { flash: run.motion === 'full' }), { signal });

  /** The analysis, held while the scene shows: the one holder of the page. The capture's state and
   * the letting go are told on `vg.steps` (`capture`, `release`) to the parts that draw them. */
  function open() {
    if (run.holder) return;
    // the wave stream while the core has it: the scope draws the sound's own window
    run.holder = (core.analysisWave ?? core.analysis).open({
      hello: (data) => feed.hello(data.now_ms, clock()),
      capture: (data) => {
        feed.capture(data);
        vg.steps.dispatchEvent(new globalThis.CustomEvent('capture', { detail: data }));
      },
      frame: (text) => feed.push(text, clock()),
    });
  }

  function close() {
    run.holder?.close();
    run.holder = null;
    budget.pause();
    feed.release();
    vg.steps.dispatchEvent(new globalThis.Event('release'));
  }

  /** Size the canvas's backing store for the CSS size and the budget's density. */
  function fit() {
    if (!run.gpu) return;
    const { width, height } = run.css;
    run.gpu.size(width * budget.scale, height * budget.scale);
  }

  function resize(width, height, density) {
    run.css = { width, height, density };
    budget.size(width, height, density);
    fit();
  }

  /** No GPU scene: the still of the valley and the quiet line, the feed goes on at Still pace. */
  function fallback(words = NO_GPU_WORDS) {
    run.tier = 'none';
    const still = doc.createElement('div');
    still.id = 'vg-still';
    preview(still);
    const line = doc.createElement('p');
    line.id = 'vg-quiet';
    line.textContent = words;
    still.append(line);
    canvas.after(still);
    run.still = still;
  }

  /** Whether this tab lost its graphics before. */
  function lostBefore() {
    try {
      return win.sessionStorage.getItem(LOST_KEY) !== null;
    } catch {
      return returns.made > 0;
    }
  }

  /** The still of a scene whose graphics were reset. The theme is mounted anew after the next wait, once
   * the page is on show with no menu or popup over it (a remount shuts them); after the last one it is the person's to reload. */
  function reset() {
    try {
      win.sessionStorage.setItem(LOST_KEY, '1');
    } catch {
      // a browser that keeps nothing: `returns` knows it for the page's life
    }
    if (feed.director.state.time >= HEALED_S) returns.made = 0;
    const wait = core.remount ? RETURN_MS[returns.made] : undefined;
    fallback(wait === undefined ? RESET_WORDS : RETURN_WORDS);
    if (wait === undefined) return;
    returns.made++;
    const back = () => {
      if (signal.aborted) return;
      if (!doc.hidden && !core.frame.covered()) core.remount({ focus: false });
      // the mount ends this page's `signal`; an ask that came to nothing (a switch of themes is going) is made again
      win.setTimeout(back, RETURN_LOOK_MS);
    };
    win.setTimeout(back, wait);
  }

  /** The browser took the GPU away (`gpu.lost`): nothing draws on it again, so the scene and the
   * renderer are let go, and the still says why. */
  function lost(gpu) {
    if (signal.aborted || run.gpu !== gpu) return;
    const { layers } = run;
    run.gpu = null;
    run.layers = null;
    try {
      layers?.ctx.coverTexture?.dispose?.();
      layers?.dispose();
    } catch (error) {
      globalThis.console?.info?.('Void Garden: the lost scene did not free all', error);
    }
    disposeAfterFrames(gpu, win);
    reset();
  }

  /** Whether the browser offers a GPU canvas at all (checked before the vendored files load). */
  const offered = () => Boolean(win?.navigator?.gpu || win?.WebGL2RenderingContext);

  async function init() {
    // the mount is still building the page: the wire touches its children after it
    await null;
    if (signal.aborted) return;
    if (!offered()) {
      fallback();
      return;
    }
    let gpu = null;
    let probeLost = false;
    try {
      const load = async () => {
        const three = await loadThree();
        run.load.three ??= clock();
        return three;
      };
      // the tier: the Renderer row's, else the kept pick of this browser, GPU and size, else the
      // faster of the two measured now (tier-probe.js)
      const choice = await pickTier({
        prefs: core.prefs, canvas, createGpu, makeLayers, load, levels: budgetView(budget),
        seed: feed.director.state.seed, signal,
      });
      run.pick = choice.pick;
      probeLost = choice.lost === true;
      if (signal.aborted) return;
      gpu = await createGpu({
        canvas, forceWebGL: choice.tier === 'webgl2', why: choice.why, load,
      });
      run.load.gpu = clock();
      if (signal.aborted) {
        gpu.dispose?.();
        return;
      }
      budget.device(`${gpu.caps?.tier ?? gpu.tier}|${gpu.caps?.device ?? ''}`);
      budget.allowSmaa((gpu.caps?.tier ?? gpu.tier) === 'webgpu'); // 0.46.0 2.3 hook (the SMAA pass is a WebGPU one)
      run.layers = makeLayers(gpu, { seed: feed.director.state.seed, kind: feed.director.state.worldKind, wfx: budget.wfx }); // 0.43.0 2.1 hook; 0.44.0 F2 hook (wfx)
      run.load.layers = clock();
      run.gpu = gpu;
      run.target = gpu.target(READ.w, READ.h);
      fit();
      run.tier = gpu.tier;
      gpu.onLost = () => lost(gpu);
      if (gpu.lost) lost(gpu);
    } catch (error) {
      // a throw over a lost device, here or in the probe, or graphics refused after a loss, is the
      // browser's reset, not a missing GPU
      const wasReset = gpu?.lost === true || probeLost || lostBefore();
      gpu?.dispose?.();
      run.gpu = null;
      run.layers = null;
      if (!signal.aborted) {
        globalThis.console?.info?.('Void Garden: no GPU scene', error);
        if (wasReset) reset();
        else fallback();
      }
    }
  }

  const motionNow = (ms) => {
    if (ms - run.motionAt >= MOTION_READ_MS) {
      run.motionAt = ms;
      run.motion = motionOf(core.prefs);
      run.slowStart.on = slowStartOn(core.prefs) || (run.slowStart.word !== null && run.slowStart.word !== 'off'); // 0.46.0 5.2 hook (a pinning debug word asks for the option too)
      if (budget.setDetail(detailPref())) fit();
    }
    return run.motion;
  };

  /** The least ms between draws now: the level's, and the cap's; the Still pace with no GPU
   * scene. */
  function pace() {
    const playing = core.model.page().host?.track?.status === 'playing';
    const idle = run.quietSince !== null && run.drawnAt - run.quietSince >= SILENT_FOR;
    const motion = motionNow(clock());
    run.asked = run.tier === 'none' ? STILL_PACE : paceOf({
      motion, silent: idle, playing, coarse,
    });
    // choosing Full from a slower level: the cost is found out in about a second
    if (motion === 'full' && run.motionWas !== 'full') budget.probe();
    run.motionWas = motion;
    run.pace = paceUnder({ asked: run.asked, capped: budget.capped });
    return run.pace;
  }

  /** The cover of `track` read for the palette: a new track, or a new cover, starts from its seeded
   * pair; the cover's pair follows once it is drawn (a cover that is gone leaves the seeded
   * one). */
  function coverOf(track) {
    const hash = track?.cover ?? null;
    const key = `${track?.headline ?? ''}\u0000${track?.artist ?? ''}\u0000${hash ?? ''}`;
    if (key === run.coverKey) return;
    run.coverKey = key;
    feed.cover(null);
    keepCover(null);
    if (hash === null || run.tier === 'none') return;
    decode(`api/v1/host/cover?v=${encodeURIComponent(hash)}`).then((got) => {
      if (signal.aborted || run.coverKey !== key) return;
      // a decode gives `{ pixels, copy }` (a seam may give the bytes alone)
      const pixels = got?.pixels ?? got ?? null;
      const copy = got?.copy ?? null;
      feed.cover(pixels, copy);
      keepCover(copy !== null && fromCover(pixels) !== null ? copy : null);
    }, () => {});
  }

  /** The cover's copy (a canvas, or null for none: no cover, a grey one, one that failed to load) kept for the cover lens. */
  function keepCover(canvas) {
    run.coverCanvas = canvas;
    syncCover();
  }

  /** The cover's texture on the layers' context (`ctx.coverTexture`, null for none): made again when the copy or the
   * layers change, the old one let go. */
  function syncCover() {
    const ctx = run.layers?.ctx;
    if (!ctx || (run.coverFor === ctx && run.coverBound === run.coverCanvas)) return;
    ctx.coverTexture?.dispose?.();
    ctx.coverTexture = null;
    const { T } = ctx;
    if (run.coverCanvas && T?.CanvasTexture) {
      const tex = new T.CanvasTexture(run.coverCanvas);
      // kept as the picture's own display values; mirrored past its edge; no mip levels for a 512 px picture
      tex.colorSpace = T.NoColorSpace;
      tex.wrapS = T.MirroredRepeatWrapping;
      tex.wrapT = T.MirroredRepeatWrapping;
      tex.generateMipmaps = false;
      tex.minFilter = T.LinearFilter;
      tex.needsUpdate = true;
      ctx.coverTexture = tex;
    }
    run.coverFor = ctx;
    run.coverBound = run.coverCanvas;
  }

  /** One step of the feed and the rig at page time `seconds`; sends the `step`. */
  function tick(dt, seconds) {
    const ms = seconds * 1000;
    const model = core.model.page();
    // the daemon's clock now, from the analysis hello's offset (none before it: the facts' own)
    const { offsetMs } = feed.model;
    const nowMs = Number.isFinite(offsetMs) ? ms + offsetMs : null;
    const state = feed.step(dt, ms, {
      far: rig.far(),
      page: model,
      changed: computerOf(model).changes,
      side: core.computer?.side?.() ?? 'device',
      nowMs,
      level: levelOf(run.motion),
      afford: forcedDrift ? budgetView(budget, affordInto, forcedDrift) : budget.levels,
      wallMs: wall(),
      gapS: run.gapS, // 0.43.0 1.6 hook
      slowStart: run.slowStart, // 0.46.0 5.2 hook
      holdBuild: run.hold.active, // 0.44.0 1.4 hook (the change waits for its world: the journey and its cover wait too)
    });
    const live = pointer.step(dt);
    // a new seed reaches the rig before its step, the layers after it (whichever came up first). A flight that has come
    // far starts its depth over in the black that hides the change, so the new world's first pose is where it goes on from
    if (state.seed !== run.rigSeed) {
      run.rigSeed = state.seed;
      rig.reseed(state.seed);
      const { warp } = state.vj;
      const black = state.director.fade === 0 || (warp.kind === 'dip' && warp.switched);
      if (black && rig.far()) rig.home();
    }
    rig.step(dt, {
      motion: run.motion,
      mouse: live.mouse,
      swing: live.swing,
      flood: live.flood,
      features: state.features,
      cues: state.cues,
      director: state.director,
      events: state.events,
      vj: state.vj, // 0.43.0 1.7 hook
      aspect: run.css.width / Math.max(1, run.css.height),
      terrain: run.layers?.ctx.terrain ?? undefined,
      budget: budget.levels, // 0.46.0 2.1 hook (the speed's ceiling follows the land's step)
      scenes: feed.vj?.scenes, // 0.46.0 2.1 hook (the shots change on the scene clock's boundaries)
    });
    rig.u.light = levelOf(run.motion); // 0.41.0 4.2 hook
    rig.u.calm = rig.u.light < 1 ? 1 : 0; // 0.46.0 2.3 hook: the layers' hit gate is the same level as the light's
    // the camera, the uniforms and the time the layers draw from: the live camera through the
    // timewarp (the rig's own with a neutral VJ)
    warpIn.cam = journeyCam.pose(rig.cam, state.vj.journey, state.t, run.layers?.builds ?? 0, run.layers?.ctx.terrain ?? null); // 0.43.0 2.1 hook: a journey's move of the camera
    warpIn.u = rig.u;
    warpIn.t = state.t;
    warpIn.V = state.vj;
    warpIn.events = state.events; // 0.43.0 1.6 hook
    warpIn.director = state.director; // 0.43.0 1.6 hook
    warpIn.terrain = run.layers?.ctx.terrain ?? undefined; // 0.43.0 1.6 hook
    warpIn.gapS = run.gapS; // 0.43.0 1.6 hook
    if (state.vj.moment.kind === 'bullet' || state.vj.hit.kind === 'crash') { // 0.43.0 L2.1 hook; 0.44.0 5.1 hook (crash)
      const lc = run.layers?.ctx;
      subjects.hero.hs = lc?.hero ? lc.hero.hs : 0;
      const at = lc?.hero?.at; // 0.44.0 5.1 hook (the centre record's place); 0.46.0 3.6 hook (the bullet reads it too: a slab's `pos` is its foot, sunk under the ground while it rises)
      if (at) {
        subjects.hero.x = at.x;
        subjects.hero.y = at.y;
        subjects.hero.z = at.z;
      } else if (lc?.hero) [subjects.hero.x, subjects.hero.y, subjects.hero.z] = lc.hero.pos;
      subjects.lights = lc?.objectLights ?? null;
      subjects.beacons = lc?.beacons?.members ?? null;
      warpIn.subjects = subjects;
    }
    run.warped = timewarp.step(dt, warpIn);
    run.savedAt ??= seconds;
    if (seconds - run.savedAt >= MEMORY_SAVE_S) {
      run.savedAt = seconds;
      saveMemory();
    }
    if (state.running && state.silent) run.quietSince ??= seconds;
    else run.quietSince = null;
    if (run.layers && needsBuild(run.layers, state.seed, state.director.worldKind)) {
      // a world made ahead and still compiling is waited for, up to a bar: the build would block on its link
      if (!run.hold.wait(run.layers.waiting?.(state.seed, state.director.worldKind) === true, seconds)) { // 0.44.0 1.4 hook
        run.layers.build(state.seed, state.director.worldKind); // 0.43.0 2.1 hook
        run.built = true;
      }
    } else {
      run.hold.wait(false, seconds); // 0.44.0 1.4 hook
    }
    // the VJ's world made ahead of its change (conductor.js `vj-prepare`)
    // (asked for once: an ask that comes before the first draw is kept for the frame after it)
    for (let i = 0; i < state.events.length; i++) { // 0.44.0 1.4 hook
      const e = state.events[i];
      if (e.type === 'vj-prepare') run.nextWorld = e;
    }
    if (run.nextWorld && run.layers && run.compiled === true && run.draws > 0) {
      run.layers.prepare?.(run.nextWorld.kind, run.nextWorld.seed);
      run.nextWorld = null;
    }
    coverOf(model.host?.track);
    syncCover(); // 0.44.0 1.5 hook (layers built after the cover came)
    run.sent++;
    vg.steps.dispatchEvent(new globalThis.CustomEvent('step', { detail: state }));
    return state;
  }

  /** What the layers read of the director: this step's events, its state and section, the cues
   * (no flash limit: a layer that flashes does, by the Motion level). */
  const directed = (state) => ({
    events: state.events,
    director: state.director,
    section: state.section,
    cues: state.cues,
    scope: state.scope,
    placement: state.placement,
    live: state, track: core.model.page().host?.track ?? null, // 0.41.0 2.5 hook: the marks layer reads the feed's step and the track
    vj: state.vj, // 0.43.0 1.1 hook: the live VJ's state
  });

  /** The audio `state` carries, sent to the layers' buffers. */
  const sendAudio = (layers, state) => layers.ctx.audio.set({
    left: state.bands.left, right: state.bands.right, bins: state.bins,
  });

  /** After the first draw (which does not wait for it): what the first compile left out because it was hidden is compiled in the
   * background (`layers.showAll`: the plants past the trees, the sphere's other forms, the split backdrop's quad), then the
   * chain's own passes that no frame has drawn yet, so the first frame that shows one of them builds nothing. */
  function warmLate(layers, gpu) { // 0.44.0 H6 hook
    if (!gpu.compile || !layers.showAll) return;
    const { ctx } = layers;
    Promise.resolve(gpu.compile(ctx.scene, ctx.camera, layers.showAll)).catch(() => {});
    ctx.chain?.warmLate?.();
  }

  /** Draw one frame of the layers for `state`; the budget is sampled with the draw's own time: from
   * the audio upload to the render's return, not the feed's step nor its listeners'. */
  function paint(state, seconds) {
    const { layers, gpu } = run;
    if (run.compiled === null && !gpu.compile) run.compiled = true;
    if (run.compiled !== true) {
      // the first frame: the layers are updated (the land cache makes its targets and draws what is
      // in view) and every material of the scene is compiled before anything is drawn, side by side
      // where the browser can (KHR_parallel_shader_compile, WebGPU's async pipelines), the page
      // live meanwhile; the draws begin once it is done
      if (run.compiled === false) return;
      run.compiled = false;
      run.last = state;
      const began = clock();
      sendAudio(layers, state);
      run.paintedSeed = state.seed;
      layers.update({
        t: run.warped.t, dt: run.warped.dt, cam: run.warped.cam, u: run.warped.u, budget: budgetView(budget, {}, forced),
        palette: state.palette, seed: state.seed, ...directed(state),
        looping: true, // 0.41.0 2.2 hook
      });
      run.load.update = clock() - began;
      const done = () => {
        layers.ctx.skyWarm?.(false); // 0.43.0 2.3 hook
        run.compiled = true;
        run.load.compiled = clock();
      };
      layers.ctx.skyWarm?.(true); // 0.43.0 2.3 hook
      Promise.resolve(gpu.compile(layers.ctx.scene, layers.ctx.camera)).then(done, done);
      return;
    }
    const began = clock();
    run.last = state;
    gpu.timer?.begin();
    sendAudio(layers, state);
    layers.update({
      t: run.warped.t, dt: run.warped.dt, cam: run.warped.cam, u: run.warped.u,
      budget: budgetView(budget, run.view, forced),
      palette: state.palette, seed: state.seed, ...directed(state),
      looping: true, // 0.41.0 2.2 hook
    });
    const updated = clock();
    layers.draw();
    gpu.timer?.end();
    if (run.draws < 2) {
      // the first draws: the land cache's first fill (the update) and the shaders' compile (the draw)
      run.load[run.draws ? 'second' : 'first'] = { at: began, update: updated - began, draw: clock() - updated };
    }
    run.draws++;
    if (run.draws === 1) warmLate(layers, gpu); // 0.44.0 H6 hook
    const took = clock() - began;
    run.lastMs = took;
    const timed = gpu.timer?.read();
    if (timed !== null && timed !== undefined) {
      run.gpuMs = timed;
      run.gpuReadAt = began;
    }
    if (gpu.caps.timestamps && !run.gpuPending && run.draws % GPU_MS_EVERY === 0) {
      // three's timestamp pool answers the total of the last frame it timed: one frame's time
      const epoch = run.gpuEpoch;
      run.gpuAt = run.draws;
      run.gpuPending = true;
      gpu.gpuMs().then((ms) => {
        // a reading that spans a change of step is not the step's
        if (epoch !== run.gpuEpoch) return;
        run.gpuMs = ms;
        run.gpuReadAt = clock();
      }, () => {}).finally(() => { run.gpuPending = false; });
    }
    // no stale value walks the ladder: a reading that stopped coming expires
    if (run.gpuMs !== null && began - run.gpuReadAt > GPU_MS_FRESH) run.gpuMs = null;
    // the draw a new seed was built on is not a measure of the scene (the land cache fills on it)
    const reseeded = state.seed !== run.paintedSeed;
    run.paintedSeed = state.seed;
    if (!reseeded) noteDrawMs(Math.max(took, run.gpuMs ?? 0)); // 0.46.0 4.1 hook (the sponge's fall-back reads the budget's own draw ms)
    const changed = reseeded ? false : budget.sample({
      ms: took, gpuMs: run.gpuMs, gpuAt: run.gpuReadAt, seconds, full: run.asked === 0, drew: drewOf(state.vj, layers, run.drew),
    });
    if (budget.step !== run.keptStep || budget.target !== run.keptFps) {
      if (run.keptStep >= 0 && budget.step !== run.keptStep) { run.gpuEpoch++; run.gpuAt = run.draws; }
      run.keptStep = budget.step;
      run.keptFps = budget.target;
      // a pinned Detail is the viewer's choice, and a held step the checks' (neither is what this
      // screen settled on)
      if (budget.detail === 'auto' && !budget.held) core.prefs?.set?.('tier', budget.tier);
    }
    if (changed) {
      // resizing blanks the canvas: draw again at once
      fit();
      layers.refit?.();
      layers.draw();
    }
  }

  function draw(step, seconds) {
    // a world change's own rebuild (and the first frame's compile of it) is the scene's own work, not a stall: the
    // step that follows it does not count it, so the conductor's gap cut (a step over 1 s) is left to real stalls
    const spent = Math.min(step, run.ownS);
    run.ownS = 0;
    const began = clock();
    drawStep(step - spent, seconds);
    if (run.built) {
      run.built = false;
      run.ownS = (clock() - began) / 1000;
    }
  }

  function drawStep(step, seconds) {
    run.owed += step;
    const frameMs = Math.min(50, (seconds - run.offeredAt) * 1000);
    run.offeredAt = seconds;
    budget.offer(frameMs);
    // the loop waits on a timer only for a pace of 100 ms or more: a shorter one (the 30 a second
    // cap) is kept here, by leaving the frames in between undrawn
    if (run.pace < SLOW_PACE && !keepFrame({
      sinceMs: (seconds - run.drawnAt) * 1000,
      frameMs,
      paceMs: run.pace,
      atMost: coarse && !budget.capped,
    })) return;
    const dt = run.owed;
    run.owed = 0;
    // the page-clock seconds since the last draw, when the page was away (hidden, paused) or the
    // gap is over AWAY_S (a missed signal); 0 otherwise, a slow frame is not a gap (dt is capped,
    // this is not)
    const since = run.drawnAt > 0 ? seconds - run.drawnAt : 0;
    run.gapS = run.away || since > AWAY_S ? since : 0; // 0.43.0 1.6 hook
    run.away = false;
    run.drawnAt = seconds;
    const state = tick(dt, seconds);
    // a held picture (a freeze burst) skips its draw: the canvas keeps the last one, at no cost
    if (!run.gpu) return;
    if (holdGuard.skip(holdOf(state.vj), seconds)) {
      // the layers read their events from painted frames: the skipped draw's go on to the next one
      run.carried.push(state.events);
      return;
    }
    if (run.carried.length) {
      run.carried.push(state.events);
      state.events = run.carried.flat();
      run.carried.length = 0;
    }
    paint(state, seconds);
  }

  const loop = core.lifecycle.canvasLoop({
    canvas,
    draw,
    resize,
    reduced: 'theme',
    pace,
    watchVisible: (options) => core.lifecycle.watchVisible({
      ...options,
      onVisible: (on) => {
        if (!on) run.away = true;
        options.onVisible?.(on);
      },
      onShow: open,
      onHide: () => {
        run.away = true;
        close();
      },
    }),
    matchMedia: (query) => win.matchMedia(query),
  });
  win.addEventListener?.('pagehide', () => { run.away = true; }, { signal });
  loop.start();
  signal.addEventListener('abort', () => {
    loop.stop();
    close();
    saveMemory();
    if (run.layers?.ctx) run.layers.ctx.coverTexture?.dispose?.(); // 0.44.0 1.5 hook
    run.layers?.dispose();
    // not at once: a device destroyed right after a draw hung the next theme's frames on Firefox
    disposeAfterFrames(run.gpu, win);
    run.gpu = null;
    run.layers = null;
    run.still?.remove();
  }, { once: true });
  init();

  /** A still of a forced transition (`journey:<kind>` or `warp:dip`): the VJ's state with that transition `t` seconds into it
   * (it begins again every length + `STILL_REST_S`), held, so a still or a clip made of stills shows the cover or the dip it is
   * about (`{}` when nothing is forced: a still has no `vj` key). */
  const stillV = createV(); // 0.46.0 2.6 hook
  const stillHold = { vj: stillV };
  const NO_TRANSITION = Object.freeze({});
  function stillTransition(t) { // 0.46.0 2.6 hook
    const kind = vjAsked?.journey ?? null;
    const dip = !kind && vjAsked?.warp === 'dip';
    if (!kind && !dip) return NO_TRANSITION;
    neutral(stillV);
    if (kind) {
      const J = stillV.journey;
      J.kind = kind;
      J.dur = JOURNEYS[kind].dur;
      J.age = t % (J.dur + STILL_REST_S);
      J.k = Math.min(1, J.age / J.dur);
    } else {
      const switchAt = (DIP_IN_S[0] + DIP_IN_S[1]) / 2;
      const dur = flashLength(switchAt);
      stillV.warp.kind = 'dip';
      stillV.warp.switchAt = switchAt;
      stillV.warp.dur = dur;
      stillV.hit.kind = 'black';
      stillV.hit.dur = dur;
      stillV.hit.k = 1;
      stillV.warp.age = t % (dur + STILL_REST_S);
      stillV.hit.age = stillV.warp.age;
    }
    stillHold.vj = stillV;
    return stillHold;
  }

  /** One frame of the scene for `seed` at `t` seconds, from rest with no feed: the rig stepped
   * 30 a second, the layers built for the seed, the audio buffers silent, a small readback's
   * statistics. Same seed and time, same statistics whatever the live loop was playing; the live
   * seed and audio are put back after. With `onCanvas` the frame is drawn on the canvas instead,
   * under the live budget's levels (a held step), for a still: the same moment at any step. */
  async function frameFor(seed, t, onCanvas = false) {
    const { layers } = run;
    if (!layers) return null;
    // 0.41.0 3.2 hook: a still takes the debug words' shot too
    const probe = createRig({ seed, force: ASKED?.camera ?? null });
    const director = createDirector();
    director.state.seed = Number(seed);
    const values = new Features().values;
    const steps = Math.max(1, Math.round(t * FRAME_STEPS_PER_S));
    const was = layers.seed;
    const wasWorld = layers.asked ?? layers.world;
    // the still's own colour pair is the eased pair before the layers are built: a world's pick reads it, and no earlier frame may set it
    const stillPalette = forcedPalette(ASKED?.pal, `seed ${seed}`) ?? paletteOf(null, { title: `seed ${seed}`, artist: '' }); // 0.46.0 2.2 hook
    layers.ctx.u.baseA.set(stillPalette[0]);
    layers.ctx.u.baseB.set(stillPalette[1]);
    layers.ctx.u.baseAccent?.set(stillPalette[2]); // 0.46.0 2.2 hook
    layers.ctx.u.baseBase?.set(stillPalette[3]); // 0.46.0 2.2 hook
    // 0.46.0 1.2 hook; 0.46.0 G1 fix A hook: the monolith's glass/opaque wear follows `atmo.wfx`, which the atmosphere's build sets from its own word (the live budget's, kept from the last update), so the still gives it its own budget's first
    layers.list?.find((l) => l.name === 'atmosphere')?.setWfx((onCanvas ? budget : createBudget()).wfx !== false);
    // built first: the land layer sets the seed's terrain then, and the probe's camera flies
    // over it
    const stillBudget = budgetView(onCanvas ? budget : createBudget());
    stillSpan(stillBudget, () => { // 0.46.0 4.1 hook (a still's tunnel kind is picked from its own budget, never the live frames' or the governor's; a throw in the span leaves no still budget set)
      layers.build(Number(seed));
      for (let i = 0; i < steps; i++) {
        probe.step(1 / FRAME_STEPS_PER_S, {
          motion: 'full',
          features: values,
          cues: {},
          director: director.state,
          events: [],
          aspect: onCanvas ? run.css.width / Math.max(1, run.css.height) : READ.w / READ.h,
          terrain: layers.ctx.terrain ?? undefined,
        });
      }
      layers.ctx.audio.set({
        left: new Float32Array(BANDS), right: new Float32Array(BANDS), bins: new Float32Array(BINS),
      });
      layers.update({
        t, dt: 0, whole: true, cam: probe.cam, u: { ...probe.u, colRate: 1 }, budget: stillBudget,
        palette: stillPalette, seed: Number(seed),
        events: [], director: director.state, section: director.state.section, cues: {},
        ...(onCanvas ? { stillAt: t } : null), // 0.46.0 2.8 hook (the light rig's held blackout cue is a function of the still's time)
        ...stillTransition(t), // 0.46.0 2.6 hook (`{ vj }` for a forced transition, nothing else)
        // the scope draws a fixed recorded window, so a seed's frame is the same each time
        scope: fixtureView(),
        placement: place ?? placementOf({ seed: Number(seed), section: director.state.section }),
      });
    });
    if (onCanvas) {
      // the SMAA pass draws once it is compiled and its lookups have decoded: a still waits for that, so it is the same picture
      // whenever it is made (a bound keeps a pass that never comes from holding it)
      const post = layers.list?.find((l) => l.name === 'post')?.post;
      for (let waited = 0; post?.smaa.pass === 'pending' && waited < SMAA_WAIT_MS; waited += SMAA_POLL_MS) {
        await new Promise((resolve) => setTimeout(resolve, SMAA_POLL_MS));
      }
      // twice: the post chain's second frame is the settled one
      layers.draw();
      layers.draw();
      return { seed, t };
    }
    const stats = await layers.readStats(run.target);
    layers.build(was, wasWorld);
    if (run.last) sendAudio(layers, run.last);
    return { seed, t, ...stats };
  }

  return {
    loop,
    driver: {
      tier: () => run.tier,
      frame: (seed, t) => frameFor(seed, t),
      // for the stills: the live loop stops, and one frame at (seed, t) is drawn on the canvas
      freeze: () => { loop.stop(); return true; },
      still: (seed, t) => frameFor(seed, t, true),
      slowStart: () => feed.vj.start.k, // 0.46.0 5.2 hook (the slow-start pace the VJ uses now: for the checks)
      pixels: async () => (run.layers ? run.layers.readStats(run.target) : null),
      // for the checks: the hero's centre on the canvas as of the last draw, in clip units
      // (`[x, y, inFront]`), or null
      heroAt: () => {
        const scope = run.layers?.list.find((l) => l.name === 'hero')?.probe?.().h.scope.value;
        return scope ? [scope.x, scope.y, scope.z] : null;
      },
      // for the checks: the post layer's chain (its `held` targets and stages), and the renderer's
      // texture count
      post: () => run.layers?.list.find((l) => l.name === 'post')?.post ?? null,
      textures: () => run.gpu?.renderer?.info?.memory?.textures ?? null,
      // for the checks (0.43.0 2.1 hook): the layers' context, whose `world` holds the hooks and `chain` takes them
      layerCtx: () => run.layers?.ctx ?? null,
      // for the checks (0.44.0 1.4 hook): make a world ahead as the VJ's `vj-prepare` does, and whether it is still compiling
      prepare: (kind, seed) => { run.layers?.prepare?.(kind, seed); return run.layers !== null; }, // 0.44.0 1.4 hook
      waiting: (kind, seed) => run.layers?.waiting?.(seed, kind) === true, // 0.44.0 1.4 hook
      perf: () => ({
        tier: run.tier,
        words: tierWords(run.gpu?.caps),
        detail: budget.detail,
        palette: run.last?.palette ?? null,
        seeds: { rig: run.rigSeed, layers: run.layers?.seed ?? null },
        draws: run.draws,
        steps: run.sent,
        ms: run.lastMs,
        gpuMs: run.gpuMs,
        pace: run.pace,
        asked: run.asked,
        motion: run.motion,
        ...budget.levels,
        capped: budget.capped,
        step: budget.step,
        target: budget.target,
        rungs: budget.steps,
        load: { ...run.load },
        pick: run.pick,
        pointer: pointer.state(),
        river: run.layers?.ctx?.river?.pattern() ?? null, // 0.41.0 3.3 hook
        bloomIds: run.layers?.ctx?.chain?.bloomIds ?? [], // 0.44.0 G1c hook
        coldTakes: run.layers?.ctx?.chain?.coldTakes ?? 0, // 0.44.0 G1c hook (world hooks the chain took with no pipeline made ahead)
        world: run.layers ? { kind: run.layers.world ?? 'ground', off: [...(run.layers.hiddenByWorld ?? [])], builds: run.layers.builds ?? null } : null, // 0.43.0 2.1 hook
        light: run.layers?.ctx?.lightRig?.()?.state.cues ?? null, // 0.41.0 4.2 hook
        vj: vjAsked?.off ? null : vjView(run.last?.vj ?? null, memory), // 0.43.0 1.1 hook
      }),
      forceDrawMs: (ms) => { budget.forceDrawMs(ms); return true; },
      hold: (step, fps) => {
        if (budget.hold(step, fps)) {
          fit();
          run.layers?.refit?.();
        }
        return true;
      },
    },
  };
}
