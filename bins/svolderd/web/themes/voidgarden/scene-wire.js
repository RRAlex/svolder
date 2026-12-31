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
//                         steps the live VJ after the director and returns its `V` as `vj`, and the patch bay
//                         (vj/patch.js, `patch`; the address's `patch:` words) with the chords and the song's memory
//   createHoldGuard()     the guard of the held draws: `skip(held, seconds)` is true for a draw to
//                         skip (a held picture), never for more than 4 draws in a row, almost never past 100 ms
//   wireScene(vg, seams)  the scene's wire; returns `{ driver }` (`tier`, `frame`, `pixels`,
//                         `perf`, `forceDrawMs`); `seams` hands the checks their own `createGpu`,
//                         `makeLayers`, `clock` (ms) and `decodeCover(url)` (32x32 RGBA bytes
//                         or null), `vjAsked` (the address's VJ words), `wall()` (the wall clock's ms, the player's place's and the
//                         VJ memory's), `storage` (its store), `memory` (its memory) and `visit` (the scene its
//                         tracks open on: `visitOf`)

import { computerOf } from '../../core/path-words.js';
import { elapsedOf, progressOf } from '../../core/track.js';
import { BANDS, VizModel, posBand } from '../../core/viz-model.js';
import { createBudget, paceUnder } from './budget.js';
import { CueTracker } from './cues.js';
import { HOME, createDirector } from './director.js';
import { Features, isSilent } from './features.js';
import { createGpu as realCreateGpu, disposeAfterFrames, isCompiling, loadThree, tierWords } from './gpu.js';
import { History } from './history.js';
import { createLayers, needsBuild } from './layers.js';
import { levelOf } from './layers/light-rig.js';
import { DIP_IN_S, FRAME_JOURNEYS, FRAME_WARPS, createVj } from './vj/conductor.js';
import { inkMoment } from './layers/ink-plan.js';
import { HEAVY, createV, neutral } from './vj/state.js';
import { JOURNEYS, createJourneyCam } from './vj/journey.js';
import { KEY as MEMORY_KEY, createMemory, recaller } from './vj/memory.js';
import { createSongs } from './vj/songs.js';
import { createKnown } from './proto/arc-known.js';
import { createHarmony } from './vj/harmony.js';
import { LOOKS, createPatch, shownIn, voiceOf } from './vj/patch.js';
import { createViews } from './vj/patch-view.js';
import { createRhythm } from './vj/rhythm.js';
import { createSong } from './vj/song.js';
import { createTimewarp } from './vj/timewarp.js';
import { bigEffect } from './layers/zoom.js';
import { zoomStill } from './vj/zoom.js';
import { flashLength, holdOf } from './tsl/hits.js';
import { createRig, keepFrame, motionOf, paceOf } from './motion.js';
import { PALETTES, forcedPalette, fromCover, leadsApart, palette as paletteOf } from './palette.js';
import { createPointer, listen } from './pointer.js';
import { preview } from './preview.js';
import { pickTier } from './tier-probe.js';
import { ASKED, forcedRungs } from './debug.js';
import { slowStartOn } from './states.js';
import { fixtureView } from './scope-fixture.js';
import { Scope, placementOf } from './scope.js';
import { protoAsked } from './proto/index.js';
import {
  PLACES, hostOfWorld, isPlace, loadPlace, loadPlaces, placesReady,
} from './proto/places.js';
import { lookOf } from './scene-pick.js';
import { SHOWS, showOn } from './vj/turns.js';
import { seenOf } from './seen.js';
import { moduleOf } from './worlds/index.js';
import { noteDrawMs, stillSpan } from './worlds/tunnel-sponge.js';

/** The longest a world's change waits for the world made ahead to finish compiling, seconds (a bar). */
const HOLD_CAP_S = 2;

/** The wait of a world's change for the world made ahead: `wait(compiling, seconds)` is true while `compiling` and the wait is
 * under `capS` seconds old; past the cap it is false once (the change goes) and the next wait starts over. */
export function createBuildHold(capS = HOLD_CAP_S) {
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
const STILL_REST_S = 1;
const FRAME_STEPS_PER_S = 30;

/** The most draws a held picture may skip in a row, and the longest it may stay held, seconds. */
const HOLD_DRAWS = 4;
const HOLD_S = 0.1;
/** The intervals the hold guard looks back over, and the factor it widens the longest of them by. */
const HOLD_RECENT = 6;
const HOLD_MARGIN = 1.3;

/** How often the VJ's memory is saved, seconds of the page's clock. */
const MEMORY_SAVE_S = 60;

/** The scenes a page may open on: every kind of scene and every drawn place (whose own code is fetched first). An address that
 * holds something of the plain ground, one world or one land opens on the ground, as asked; one that names a scene by its number
 * opens on that. */
const OPEN_ANY = Object.freeze({ kinds: null, places: Object.freeze(Object.keys(PLACES)) });
const OPEN_GROUND = Object.freeze({ kinds: Object.freeze(['ground']), places: Object.freeze([]) });
/** The debug words' fields (debug.js) that name a part of the plain ground, and the start of the words that name a land. */
const GROUND_FIELDS = ['world', 'river', 'city', 'coverland', 'ash', 'beacon', 'flora', 'water', 'spire', 'shafts', 'blobs', 'crystalform', 'chimney', 'obj', 'atmo'];
const GROUND_WORD = /(?:^|,)\s*(?:land|ground|arch|fold|melt|morph|ripple|coverlights):/i;
export function openOn(asked, search = '') {
  if (Number.isInteger(asked?.visit?.at)) return OPEN_ANY;
  const words = new URLSearchParams(search ?? '').get('vg-debug') ?? '';
  return GROUND_FIELDS.some((key) => asked?.[key]) || GROUND_WORD.test(words) ? OPEN_GROUND : OPEN_ANY;
}

/** Which scene a page's tracks open on (director.js): the one its address asks for (`visit:<n>`), else the track's own on a page told
 * so before its first script (`__vgVisit` false: the web checks' loader, whose pictures must not change), else null: one
 * picked for this load. */
export function visitOf(asked, told) {
  if (asked === 'new') return null;
  return asked ?? (told === false ? HOME : null);
}
/** The draws before the drawn places' code is fetched: the page's first pictures do not wait for it. */
const PLACES_AFTER = 120;
/** What the first worlds hide is made ready from this draw on, a layer every so many draws. */
const UNSEEN_AFTER = 60;
const UNSEEN_EVERY = 20;
const NO_PLACES = Object.freeze([]);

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
  out.vjfx = HEAVY.includes(V?.moment?.kind) || FRAME_WARPS.includes(V?.warp?.kind) || FRAME_JOURNEYS.includes(V?.journey?.kind) || (V?.hit?.kind === 'camflash' && V.hit.hold === true); // camflash's frozen frame
  out.vjfx ||= layers?.ctx?.land?.melting === true; // the liquid ground is one of the heavy moments
  out.vjfx ||= layers?.ctx?.coverLights?.up === true;
  out.wfx = layers?.worldEffects === true;
  out.lenses = layers?.lensesDrawn ?? 0;
  return out;
}

/** How far the song is as its player tells it, `{ at, length, on, even, now }` in seconds (`length` null for a stream; `on` whether it plays, `even` whether at its own speed, `now` the
 * page's clock `nowMs`), or null where it does not say. `daemonMs` is the daemon's time; without it the place counts from when the page first saw the track, and is late by the page's load. */
export function songPlace(host, nowMs, daemonMs = null) {
  const track = host?.track ?? null;
  const far = !track ? null : daemonMs !== null && track.progress ? { elapsed: elapsedOf(track, daemonMs), length: track.length_us } : progressOf(host, track, nowMs);
  if (!far || !Number.isFinite(far.elapsed)) return null;
  return { at: far.elapsed / 1e6, length: far.length ? far.length / 1e6 : null, on: host.track.status === 'playing', even: (host.track.progress.rate_milli ?? 1000) === 1000, now: nowMs / 1000 };
}

/** The feed's runtime: the modules of the feed over the analysis' frames, with no page. `world` is the kind the
 * address's `world:<kind>` shows for every seed (the VJ then chooses its world changes among that kind); `patch` is the
 * address's `patch:` words (`{ off, recable, cables }`): off, every layer keeps the sound it reads by itself; `harmony` and `songs`
 * hear the chords and the song's sections for it. */
export function createFeed({
  place = null, force = null, memory = createMemory(), world = null, patch: cabled = ASKED?.patch ?? null,
  harmony = createHarmony(), songs = createSong(),
  strength = ASKED?.rhythm ?? null,
  visit = HOME, draw = 0, opens = { kinds: null, places: [] }, // the scene a track opens on: director.js
} = {}) {
  const model = new VizModel();
  const features = new Features();
  const director = createDirector({ // the explore keys lean by the VJ's memory
    memory, visit, draw, ...opens,
  });
  const vj = createVj({ force, memory, world });
  let vjSeed = null;
  // the VJ's step input, rewritten in place each step (with the one `jump` closure)
  const vjIn = {
    director: null, values: null, events: null, level: 1, afford: null, wallMs: 0, gapS: 0,
    slowStart: null,
    rhythm: null,
    staged: false, // the cover's landscape is up
    cover: false, // a drawable cover is in hand
    centre: ASKED?.centre ?? null, // the debug word's centre kind: the VJ cues no swap
    jump: (index, cover, kind) => director.jump?.(index, cover, vjIn.events, kind),
  };
  const tracker = new CueTracker();
  const history = new History();
  const bins = new Float32Array(BINS);
  const scope = new Scope();
  // what the feed hands the layers each frame, rewritten in place (nothing is allocated a frame)
  const scopeOut = { traces: null, gain: 1, live: false, shown: 0, level: 0 };
  let capture = null;
  let silent = true;
  let trackKey = null;
  let pair = PALETTES[0];
  let text = { title: '', artist: '' };
  let pixelsNow = null;
  // the track's scenes (each world switch starts one); each takes another colour as its lead
  let sceneN = 0;
  let trackReseed = false;
  // the patch bay, the chords and the song's memory; a section that is back leads the colours as it did
  const patch = cabled?.off ? null : createPatch({ force: cabled });
  const views = createViews();
  // the passages in which the overlays play the beat (none for `rhythm:off`, nor without the live VJ)
  const rhythm = strength === 'off' || force?.off ? null : createRhythm({ strength: strength ?? undefined });
  const rhythmIn = {
    director: null, V: null, raw: features.raw, values: features.values, events: null, level: 1, shed: false,
    objects: true, hold: false, power: 1, // whoever else holds the picture says so here: no passage opens, or only so strong a one (vj/rhythm.js)
  };
  let song = null;
  let leadN = 0;
  let bare = false; // the scene on show has no cables of its own yet
  const patchIn = {
    values: null, voice: null, events: null, harmony: null, song: null, part: null, tension: 0, level: 1, bpm: 120, quiet: true,
  };
  const harmonyIn = { beat: null, silent: true };
  let chordHeard = 0; // how sure a chord was heard in the step before
  const songIn = { frame: null, chroma: null, director: null, events: null };
  let after = null; // the colours of the scene before, whose lead hue the next one stays off
  let turn = 0; // the colouring the track opens with, by the number of its opening scene
  let lookSeen = null; // the colouring on show as the memory was told
  // what each scene's colours were drafted in (how loud, which world), kept so a scene that is back has the same;
  // one that has not begun takes what is so now
  const began = [];
  let said = null; // the scene `n` whose colours were told before it begins: they are those of the scene `k`
  const contextOf = (kind) => ({ loud: Math.round(director.state.groove.energy * 5) / 5, land: hostOfWorld(kind) });
  const beganIn = (i) => began[i] ?? contextOf(director.state.worldKind);
  const draftTo = (n) => { for (let i = 0; i <= n + turn; i++) began[i] ??= contextOf(director.state.worldKind); };
  const colours = (n) => forcedPalette(ASKED?.pal, trackKey, n + turn, beganIn) ?? paletteOf(pixelsNow, text, n + turn, beganIn);
  /** Which of the track's colour sets leads scene `n` after the colours `before`: `from` (the section's when it is just back, else the
   * scene's own), or the scene's own or one of the next three where `from` would lead with a hue like the scene before. */
  const leadOf = (n, before, from = patch?.leadOf(song, n) ?? n) => {
    let k = from;
    for (const at of [from, n, n + 1, n + 2, n + 3]) {
      k = at;
      if (!before || leadsApart(colours(at), before)) break;
    }
    return k;
  };
  /** The colours of the scene on show. */
  const lead = (from) => {
    leadN = from === undefined && said?.n === sceneN ? said.k : leadOf(sceneN, after, from);
    draftTo(leadN);
    pair = colours(leadN);
  };
  /** The colours the next world switch brings: what is told of them once is what the scene opens with, however loud the song is by then. */
  const coming = () => {
    if (said?.n !== sceneN + 1) {
      said = { n: sceneN + 1, k: leadOf(sceneN + 1, pair) };
      draftTo(said.k);
    }
    return colours(said.k);
  };
  /** Draw the cables of the scene on show, which shows the targets `shown`. */
  const plug = (shown) => {
    if (!patch) return;
    lead();
    patch.plug({
      seed: director.state.seed + sceneN, song, shown, scene: sceneN, lead: leadN,
    });
    bare = false;
  };
  /** The section on show is back: the scene that runs takes its colours, and its cables while it is young. */
  const comeBack = () => {
    patch.back({ seed: director.state.seed + sceneN, song });
    if (patch.colour.scene === leadN) return;
    leadN = patch.colour.scene;
    pair = colours(leadN);
  };

  return {
    model,
    features,
    director,
    vj,
    memory,
    tracker,
    history,
    patch,
    views,
    rhythm,
    plug,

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
      pixelsNow = pixels;
      lead(leadN);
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
      page, changed = false, side = 'device', nowMs = null, level = 1, afford = AFFORD_ALL, wallMs = 0, gapS = 0, holdBuild = false, slowStart = null, ink = null, keep = false,
      unready = null, // the kinds of world a change keeps away from for now: layers/unseen.js
      places = null, // the drawn places a scene may go to: proto/places.js; null: as before
      show = null, // the big show a layer has on: vj/turns.js
      busy = false, zoomReady = undefined, // another big effect in this visit; the endless zoom's pass is compiled
      wayOut = false, outside = false, // the way out of the tunnel's pass is compiled; the world it leads to is too
      staged = false,
      stands = null, // (the light that stands in the drawn places: whether one is about to begin or is on, proto/lights-pick.js)
      plugs = true, // false: the caller plugs a scene's cables when its world shows
      objects = true, // whether the scene shows its objects
      score = null, // the song as the drawn places play it (proto/score.js), as the draw before left it: when a drop falls
    }) {
      const running = capture?.state === 'running';
      const { frame } = model.step(pageMs);
      const seen = running ? frame : null;
      if (seen) {
        features.observe(seen);
        silent = isSilent(seen);
        spectrumOf(model.left, model.right, bins);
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
        sceneN = 0;
        began.length = 0;
        said = null;
        after = null;
        leadN = 0;
        bare = true;
        patch?.reset();
        harmony.reset?.();
        pixelsNow = null;
        trackReseed = !first;
        if (first) director.open(title, track?.artist);
        else director.track(title, track?.artist);
        turn = lookOf(director.state.opened);
        lookSeen = null;
        draftTo(leadN);
        pair = colours(leadN);
      }
      if (lookSeen !== leadN + turn) {
        lookSeen = leadN + turn;
        memory.see('world:look', String(lookOf(lookSeen)), wallMs);
      }
      if (places) director.state.places = places;
      if (unready) director.state.unready = unready;
      const events = director.step(dt, {
        frame: seen,
        raw: features.raw,
        values: features.values,
        now: pageMs,
        offsetMs: model.offsetMs ?? 0,
        mute: cues.mute,
        pause: cues.pause,
        chroma: harmony.chroma, // (as the step before heard it)
        heard: chordHeard,
        holdBuild,
      });
      // the live VJ, right after the director: a new seed reseeds it; `vj:off` leaves it neutral
      if (director.state.seed !== vjSeed) {
        vjSeed = director.state.seed;
        vj.reseed(vjSeed, director.state.worldKind, wallMs);
      }
      if (!force?.off) {
        vjIn.director = director.state;
        vjIn.values = features.values;
        vjIn.events = events;
        vjIn.level = level;
        vjIn.afford = afford;
        vjIn.wallMs = wallMs;
        vjIn.gapS = gapS;
        vjIn.slowStart = slowStart;
        vjIn.holdBuild = holdBuild;
        vjIn.rhythm = rhythm?.out ?? null; // the passage as the step before left it
        vjIn.song = song; // the song's parts as the step before heard them (a part that is back may bring its scene)
        vjIn.busy = busy;
        vjIn.show = show;
        vjIn.zoomReady = zoomReady;
        vjIn.wayOut = wayOut;
        vjIn.outside = outside;
        vjIn.ink = ink; // whether the ink's layer has it ready
        vjIn.keep = keep || stands?.holds === true;
        vjIn.staged = staged;
        vjIn.score = score;
        vjIn.far = far;
        vj.step(dt, vjIn);
        vj.V.rushHold = stands !== null && (stands.near || stands.holds);
      }
      // the passage, after the VJ, whose moments and part it reads
      if (rhythm) {
        rhythmIn.director = director.state;
        rhythmIn.V = vj.V;
        rhythmIn.raw = features.raw;
        rhythmIn.values = features.values;
        rhythmIn.events = events;
        rhythmIn.level = level;
        rhythmIn.shed = afford?.grit === false;
        rhythmIn.objects = objects;
        rhythmIn.hold = vj.V.rushLeft > 0 || !!vj.V.turn || staged || show !== null || stands?.holds === true || score?.leads === true; // (a rush or a figure of the camera or a big show has the picture)
        rhythm.step(dt, rhythmIn);
        if (score?.leads) rhythm.out.hush = true; // (the pattern has the picture: the overlays make way as they do for a passage)
      }
      // a world switch is a new scene (the reseed of a new track's fade is its first one)
      for (let i = 0; i < events.length; i++) {
        const e = events[i];
        // the scene made ahead is drafted for its own world, so the colours shown before the switch are the ones it brings
        // (told already, they stay: but for a world of another kind)
        if (e.type === 'vj-prepare' && !trackReseed && leadN <= sceneN && !(said?.n === sceneN + 1 && began[said.n + turn]?.land === hostOfWorld(e.kind))) {
          said = null;
          began[sceneN + 1 + turn] = contextOf(e.kind);
        }
        if (e.type !== 'reseed') continue;
        if (!e.jump && trackReseed) trackReseed = false;
        else {
          sceneN++;
          after = pair;
          lead();
        }
        bare = true;
      }
      // the patch bay, last: it reads the step's hits and adds its own for the layers
      harmonyIn.beat = director.state.beat ?? null;
      harmonyIn.silent = silent;
      const chord = harmony.step(dt, seen, harmonyIn);
      chordHeard = chord.sure;
      songIn.frame = seen;
      songIn.chroma = harmony.chroma;
      songIn.director = director.state;
      songIn.events = events;
      song = songs.step(dt, songIn);
      if (patch) {
        if (bare && plugs && !director.state.trackFade) plug(shownIn(hostOfWorld(director.state.worldKind ?? 'ground'), { off: moduleOf(director.state.worldKind ?? 'ground').off, drawn: isPlace(director.state.worldKind) }));
        else if (song.returned && !bare && level > 0) comeBack();
        patchIn.values = features.values;
        patchIn.voice = running ? voiceOf(model.left, model.right) : null;
        patchIn.events = events;
        patchIn.harmony = chord;
        patchIn.song = song;
        patchIn.part = vj.V.part;
        patchIn.tension = vj.V.tension;
        patchIn.level = level;
        patchIn.bpm = director.state.bpm;
        patchIn.quiet = silent || cues.mute === true || cues.pause === true;
        patch.step(dt, patchIn);
        patch.live = level > 0 && running && patch.loud !== null;
        if (patch.live) views.mark(patch, events);
      }
      history.push(features.values, dt);
      scope.step(dt, running ? model.wave : null, director.state.time);
      scopeOut.traces = scope.traces();
      scopeOut.gain = scope.gain;
      scopeOut.live = scope.live;
      scopeOut.shown = scope.shown;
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
        turns: vj.shows?.free ?? null,
        history,
        palette: pair,
        coming,
        scene: sceneN,
        patch,
        rhythm: rhythm?.out ?? null,
        harmony: chord,
        song,
        seed: director.state.seed,
        bands: { left: model.left, right: model.right },
        bins,
        scope: scopeOut,
        placement: place ?? director.state.scope,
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
    journey: V.journey.kind,
    drift: V.drift.on,
    hold: V.hold,
    drain: V.drain,
    tokens: V.tokens,
    level: V.level,
    memory: memory.size(),
  };
}

/** No big show may begin: the song's own loop has the picture (tsl/pattern.js). */
const NO_SHOWS = Object.freeze(Object.fromEntries(SHOWS.map((name) => [name, false])));

/** The passage that runs, for the readout: the strength and who leads what. */
const rhythmWords = ({ out, strength }) => (out.on
  ? `${strength}, ${out.kind} bar ${out.bar + 1} of ${out.bars}, ${out.lead}${out.answer ? ` and ${out.answer}` : ''}, ${out.figure}`
  : `${strength}, ${out.hush ? 'clear' : 'none'}`);

/** What a draw hands the layers: the budget's levels (budget.js) and whether the draws are
 * capped, written into `into` (one object a scene, not one a draw); `forced` (debug.js `forcedRungs`) keeps
 * the VJ rungs a forced word asks for on, whatever the ladder has shed. */
export function budgetView(budget, into = {}, forced = null) {
  Object.assign(into, budget.levels);
  into.capped = budget.capped;
  into.smaaable = budget.smaaable; // the SMAA pass is loaded where the tier may use it
  into.step = budget.step; // the cover lens's reflection is off at the ladder's last step
  into.steps = budget.steps;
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
  visit = visitOf(ASKED?.visit ?? null, globalThis.__vgVisit),
} = {}) {
  const { core, page, signal } = vg;
  const doc = page.ownerDocument;
  const win = doc.defaultView;
  const canvas = page.querySelector('#vg-scene');
  // a placement the address forces (`?vg-debug=scope-ring`), for checks and look runs
  const place = ASKED?.scope ?? null;
  // the live VJ's debug words reach its conductor; its memory persists in the page's
  // storage (none for `memory:off`); the wall clock is the memory's and the player's place's alone
  const store = vjAsked?.memoryOff ? null : (storage !== undefined ? storage : storageOf(win));
  const memory = memorySeam ?? createMemory({ store });
  const songs = vjAsked?.memoryOff ? null : createSongs({ store });
  const known = createKnown({ songs }); // (where the parts of a song heard before begin)
  const feed = createFeed({
    place, force: vjAsked, memory, world: ASKED?.world ?? null,
    visit, draw: wall(), opens: openOn(ASKED, globalThis.location?.search),
  });
  // the VJ rungs a forced word keeps on (a look run shows what it forces)
  const forced = forcedRungs({ vj: vjAsked, world: ASKED?.world ?? null });
  // the conductor's own picks keep the ladder's word, except a forced drift (`moment:drift` or `warp:drift`):
  // it also lifts the conductor's drift allowance, so the forced drift can start whatever the ladder shed
  const forcedDrift = forced?.drift ? Object.freeze({ drift: true }) : null;
  const affordInto = {};
  const timewarp = createTimewarp();
  const journeyCam = createJourneyCam(); // the camera through a journey's switch
  const warpIn = {
    cam: null, u: null, t: 0, V: null, events: null, director: null, terrain: undefined, gapS: 0,
    subjects: null,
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
  // the camera's debug words (`?vg-debug=shot:orbit,cut:1`) reach the rig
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
    slowStart: { on: false, word: ASKED?.slowstart ?? null }, // the option and the debug word; read at the Motion poll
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
    scene: 0, // the scene on show and its colours
    shownPalette: null,
    weather: null,
    ownS: 0, // seconds the last draw spent on that rebuild, left out of the next step's dt
    keptStep: -1,
    keptFps: 0,
    // the scene's last drawn seed (a draw on which it changes is not sampled by the budget), the
    // memory's last save, and what the layers are handed (the timewarp's camera, uniforms, time)
    paintedSeed: null, savedAt: null, warped: null, hold: createBuildHold(),
    gpuAt: 0, gpuReadAt: -Infinity, gpuEpoch: 0, gpuPending: false, rigSeed: 0, last: null, coverKey: null,
    coverPicture: null, // the track's cover as it is, for its landscape
    coverCanvas: null, coverFor: null, coverBound: null, // the cover lens's copy and where it is bound
    coverArt: null, // the copy of any cover, grey ones too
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
  // pagehide), and the songs with it; `memory:off` neither loads nor saves
  const persist = !vjAsked?.memoryOff;
  const saveMemory = () => { if (persist) { memory.save(); known.save(); } };
  if (persist) { memory.load(); songs.load(MEMORY_KEY); }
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

  /** The code of the drawn place the page opens on, fetched before its layers are made. A machine whose ladder has no step left opens on
   * the world the place stands in for, unless the address names the scene. */
  async function placeCode() {
    const { state } = feed.director;
    if (isPlace(state.worldKind) && !Number.isInteger(visit?.at) && budget.step >= budget.steps) state.worldKind = hostOfWorld(state.worldKind);
    // (another track may have come meanwhile, with a place of its own)
    for (let i = 0; i < 3 && isPlace(state.worldKind) && !placesReady().includes(state.worldKind); i++) await loadPlace(state.worldKind);
  }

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
      await placeCode();
      if (signal.aborted) {
        gpu.dispose?.();
        return;
      }
      budget.allowSmaa((gpu.caps?.tier ?? gpu.tier) === 'webgpu'); // the SMAA pass is a WebGPU one
      run.layers = makeLayers(gpu, { seed: feed.director.state.seed, kind: feed.director.state.worldKind, wfx: budget.wfx });
      if (run.layers.ctx) run.layers.ctx.recall = recaller(memory, wall); // a visit's look is the one shown longest ago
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
      run.slowStart.on = slowStartOn(core.prefs) || (run.slowStart.word !== null && run.slowStart.word !== 'off'); // a pinning debug word asks for the option too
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
    run.coverArt = null;
    run.coverPicture = null;
    keepCover(null);
    if (hash === null || run.tier === 'none') return;
    decode(`api/v1/host/cover?v=${encodeURIComponent(hash)}`).then((got) => {
      if (signal.aborted || run.coverKey !== key) return;
      // a decode gives `{ pixels, copy }` (a seam may give the bytes alone)
      const pixels = got?.pixels ?? got ?? null;
      const copy = got?.copy ?? null;
      feed.cover(pixels, copy);
      run.coverArt = copy;
      run.coverPicture = copy; // of any colour, or of none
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
    if (ctx) ctx.coverArt = run.coverArt;
    if (ctx) ctx.coverPicture = run.coverPicture;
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

  /** The drawn places a scene may go to now: those whose code is here, none while the address holds one world or land, nor on a
   * machine whose ladder has no step left: it has nothing to give for a land dearer than the plain one. */
  const oneWorld = Boolean(ASKED?.world) || protoAsked(globalThis.location?.search) !== null;
  const placesNow = () => (oneWorld || !run.layers || budget.step >= budget.steps ? NO_PLACES : placesReady());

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
      gapS: run.gapS,
      slowStart: run.slowStart,
      holdBuild: run.hold.active, // the change waits for its world: the journey and its cover wait too
      busy: bigEffect(run.layers?.ctx),
      // the pass and the world the fall ends in are compiled: a world still compiling at the throw would stop the picture
      zoomReady: run.layers?.ctx.chain?.zoomReady === true && run.layers.waiting?.(run.last?.vj?.zoom?.nextSeed, run.last?.vj?.zoom?.nextKind) !== true,
      // the pass of the flight out of the tunnel, and with it the world outside
      wayOut: run.layers?.ctx.chain?.wayOutReady === true,
      outside: run.layers?.ctx.chain?.wayOutReady === true && run.layers.waiting?.(run.last?.vj?.journey?.nextSeed, run.last?.vj?.journey?.nextKind) !== true,
      keep: run.layers?.ctx.fold?.keep === true || rig.acro().name !== null, // the scene stays for its fold and the drop after it; and for a figure of the camera
      staged: run.layers?.ctx.coverLand?.staged === true,
      stands: run.layers?.ctx.stands ?? null,
      plugs: !run.layers, // with layers: once the scene's world is built
      objects: run.layers?.shows?.('objects') !== false, // a tunnel shows none: they cannot lead a passage there
      ink: run.layers?.ctx.ink ?? null,
      score: run.layers?.ctx.score ?? null,
      places: placesNow(),
      unready: oneWorld ? null : run.layers?.leaveOut?.(placesNow()),
      // while the next world is waited for, what is on is the last scene's
      show: run.layers && !needsBuild(run.layers, feed.director.state.seed, feed.director.state.worldKind) ? showOn(run.layers.ctx) : null,
    });
    if (!run.layers && isPlace(state.director.worldKind)) loadPlace(state.director.worldKind); // beside the renderer's own files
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
    const heard = feed.views.cameraFor(state); // the camera's cable
    rig.step(dt, {
      motion: run.motion,
      mouse: live.mouse,
      swing: live.swing,
      flood: live.flood,
      features: state.features,
      cues: state.cues,
      director: heard.director,
      events: heard.events,
      vj: state.vj,
      aspect: run.css.width / Math.max(1, run.css.height),
      terrain: run.layers?.ctx.terrain ?? undefined,
      budget: budget.levels, // the speed's ceiling follows the land's step
      scenes: feed.vj?.scenes, // the shots change on the scene clock's boundaries
      // no figure of the camera while the ground itself goes; a city, blobs and lit covers are places like any other
      busy: run.layers?.ctx.melt?.lifting === true || run.layers?.ctx.coverLand?.staged === true || run.layers?.ctx.fold?.keep === true,
    });
    state.vj.gait = rig.fly().gait; // the VJ and the overlays read when the camera rushes
    state.vj.rushLeft = rig.gait().left;
    state.vj.turn = rig.acro().name; // the figure the camera flies: the rest stays plain
    state.vj.rolling = rig.slow().name !== null ? rig.slow().dir : 0;
    const wait = run.layers?.ctx.coverLand?.park(rig.cam.anchorZ, dt) ?? null;
    if (wait !== null) rig.carry(wait); // the flight waits at the far end of the cover's landscape
    rig.u.light = levelOf(run.motion);
    rig.u.calm = rig.u.light < 1 ? 1 : 0; // the layers' hit gate is the same level as the light's
    // the camera, the uniforms and the time the layers draw from: the live camera through the
    // timewarp (the rig's own with a neutral VJ)
    warpIn.cam = journeyCam.pose(rig.cam, state.vj.journey, state.t, run.layers?.builds ?? 0, run.layers?.ctx.terrain ?? null); // a journey's move of the camera
    warpIn.u = rig.u;
    warpIn.t = state.t;
    warpIn.V = state.vj;
    warpIn.events = state.events;
    warpIn.director = state.director;
    warpIn.terrain = run.layers?.ctx.terrain ?? undefined;
    warpIn.gapS = run.gapS;
    if (state.vj.moment.kind === 'bullet' || state.vj.hit.kind === 'crash') {
      const lc = run.layers?.ctx;
      subjects.hero.hs = lc?.hero ? lc.hero.hs : 0;
      const at = lc?.hero?.at; // the centre record's place; the bullet reads it too: a slab's `pos` is its foot, sunk under the ground while it rises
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
    // the weather on show is kept with the scenes, so the next page load opens on another
    const weather = run.layers?.ctx?.atmo?.name ?? null;
    if (weather !== run.weather && weather !== null) memory.see('world:weather', weather, wall());
    run.weather = weather;
    // the scene the page opened on is kept soon, for a page that is not left in good order
    run.savedAt ??= seconds - MEMORY_SAVE_S + 3;
    if (seconds - run.savedAt >= MEMORY_SAVE_S) {
      run.savedAt = seconds;
      saveMemory();
    }
    if (state.running && state.silent) run.quietSince ??= seconds;
    else run.quietSince = null;
    const switching = run.layers && needsBuild(run.layers, state.seed, state.director.worldKind);
    // a new scene's colours take hold at its world's switch; the old world keeps its own while
    // the new one is waited for
    const next = state.palette;
    const newScene = switching && state.scene !== run.scene;
    if (newScene && run.shownPalette) state.palette = run.shownPalette;
    if (switching) {
      // a world made ahead and still compiling is waited for, up to a bar: the build would block on its link
      if (!run.hold.wait(run.layers.waiting?.(state.seed, state.director.worldKind) === true, seconds)) {
        if (newScene) {
          state.palette = next;
          run.layers.recolour?.(next, state.patch ? LOOKS[state.patch.colour.turn] : null);
          run.scene = state.scene;
        }
        run.layers.build(state.seed, state.director.worldKind);
        run.built = true;
      }
    } else {
      run.hold.wait(false, seconds);
      run.scene = state.scene;
    }
    run.shownPalette = state.palette;
    // the cables of a scene, among what it shows, once its world is on show
    const scene = `${state.seed}:${state.scene}`;
    if (run.layers && run.plugged !== scene && !state.director.trackFade && !needsBuild(run.layers, state.seed, state.director.worldKind)) {
      const shows = run.layers.targets;
      if (shows) feed.plug(shows);
      run.plugged = scene;
    }
    // the VJ's world made ahead of its change (conductor.js `vj-prepare`)
    // (asked for once: an ask that comes before the first draw is kept for the frame after it)
    for (let i = 0; i < state.events.length; i++) {
      const e = state.events[i];
      if (e.type === 'vj-prepare') run.nextWorld = e;
    }
    if (run.nextWorld && run.layers && run.compiled === true && run.draws > 0) {
      run.layers.prepare?.(run.nextWorld.kind, run.nextWorld.seed);
      run.nextWorld = null;
    }
    coverOf(model.host?.track);
    syncCover(); // layers built after the cover came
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
    live: state, track: core.model.page().host?.track ?? null, // the marks layer reads the feed's step and the track
    vj: state.vj, // the live VJ's state
    turns: run.layers?.ctx.score?.leads ? NO_SHOWS : state.turns, // which big show may begin in this scene (none while the pattern has the picture)
    patch: state.patch, // the scene's cables
    rhythm: state.rhythm, // the passage in which the overlays play the beat
    coming: state.coming, // the next scene's colours
    place: songPlace(core.model.page().host, wall(), feed.model.offsetMs === null ? null : clock() + feed.model.offsetMs), known, // how far the song is, by its player, and what is remembered of it
    gapS: run.gapS, // seconds the page was away: the step itself is capped
  });

  /** The audio `state` carries, sent to the layers' buffers. */
  const sendAudio = (layers, state) => layers.ctx.audio.set({
    left: state.bands.left, right: state.bands.right, bins: state.bins,
  });

  /** After the first draw (which does not wait for it): what the first compile left out because it was hidden is compiled in the
   * background (`layers.showAll`: the plants past the trees, the sphere's other forms, the split backdrop's quad), then the
   * chain's own passes that no frame has drawn yet, so the first frame that shows one of them builds nothing. */
  function warmLate(layers, gpu) {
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
      layers.ctx.drawn = false; // the city is made once the scene has been drawn
      layers.update({
        t: run.warped.t, dt: run.warped.dt, cam: run.warped.cam, u: run.warped.u, budget: budgetView(budget, {}, forced),
        palette: state.palette, seed: state.seed, ...directed(state),
        looping: true,
      });
      run.load.update = clock() - began;
      const done = () => {
        layers.ctx.skyWarm?.(false);
        run.compiled = true;
        run.load.compiled = clock();
      };
      layers.ctx.skyWarm?.(true);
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
      looping: true,
    });
    const updated = clock();
    layers.draw();
    layers.ctx.drawn = true;
    gpu.timer?.end();
    if (run.draws < 2) {
      // the first draws: the land cache's first fill (the update) and the shaders' compile (the draw)
      run.load[run.draws ? 'second' : 'first'] = { at: began, update: updated - began, draw: clock() - updated };
    }
    run.draws++;
    if (run.draws === 1) warmLate(layers, gpu);
    if (run.draws === PLACES_AFTER && !oneWorld) loadPlaces(undefined, run.gpu.T);
    if (!run.unseen && run.draws >= UNSEEN_AFTER && run.draws % UNSEEN_EVERY === 0 && !oneWorld) {
      run.unseen = layers.unseen?.() ?? null;
      const over = () => { run.unseen = null; };
      run.unseen?.then(over, over);
    }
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
    if (!reseeded) noteDrawMs(Math.max(took, run.gpuMs ?? 0)); // the sponge's fall-back reads the budget's own draw ms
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
    run.gapS = run.away || since > AWAY_S ? since : 0;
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
    if (run.layers?.ctx) run.layers.ctx.coverTexture?.dispose?.();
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
  const stillV = createV();
  const stillHold = { vj: stillV };
  let inkSeed = 0; // the seed of a still's ink: the frame's own seed is the new scene's once it is open
  const NO_TRANSITION = Object.freeze({});
  function stillTransition(t) {
    const kind = vjAsked?.journey ?? null;
    const dip = !kind && vjAsked?.warp === 'dip';
    const falls = !kind && vjAsked?.warp === 'zoom';
    const ink = !kind && vjAsked?.warp === 'ink';
    if (!kind && !dip && !falls && !ink) return NO_TRANSITION;
    neutral(stillV);
    if (ink) {
      inkMoment(stillV.warp, t, stillHold.opened === true, inkSeed);
      stillHold.vj = stillV;
      return stillHold;
    }
    if (falls) {
      zoomStill(t, stillV.zoom);
      if (stillV.zoom.stage !== null) stillV.warp.kind = 'zoom';
    } else if (kind) {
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

  /** A still of the ink: the scene of `seed` is drawn first (the ink drags its picture along), then, once the hearts are open, the
   * scene of the next seed with the ink over it, stepped from its start. */
  async function inkStill(seed, t) {
    const layer = run.layers?.list.find((l) => l.name === 'ink');
    stillHold.opened = false;
    inkSeed = Number(seed);
    stillHold.coming = () => forcedPalette(ASKED?.pal, `seed ${Number(seed) + 1}`) ?? paletteOf(null, { title: `seed ${Number(seed) + 1}`, artist: '' });
    let out = await frameFor(seed, t, true);
    for (let waited = 0; layer && !layer.probe().ready && waited < SMAA_WAIT_MS; waited += SMAA_POLL_MS) {
      await new Promise((resolve) => setTimeout(resolve, SMAA_POLL_MS));
      if (run.layers.ctx.chain?.inkPass?.ready) out = await frameFor(seed, t, true);
    }
    if (inkMoment(stillV.warp, t, true, inkSeed)) {
      stillHold.opened = true;
      // the renderer draws a scene's pass once an animation frame: in the same one the next scene would be the last one's picture
      await new Promise((resolve) => {
        const late = setTimeout(resolve, 1000); // a hidden page has no animation frames
        requestAnimationFrame(() => { clearTimeout(late); resolve(); });
      });
      await frameFor(Number(seed) + 1, t, true);
      stillHold.opened = false;
    }
    return out;
  }

  /** One frame of the scene for `seed` at `t` seconds, from rest with no feed: the rig stepped
   * 30 a second, the layers built for the seed, the audio buffers silent, a small readback's
   * statistics. Same seed and time, same statistics whatever the live loop was playing; the live
   * seed and audio are put back after. With `onCanvas` the frame is drawn on the canvas instead,
   * under the live budget's levels (a held step), for a still: the same moment at any step. */
  async function frameFor(seed, t, onCanvas = false) {
    const { layers } = run;
    if (!layers) return null;
    // a still takes the debug words' shot too
    // a still has no music to fly by, so it keeps the plain factor (the same place for a seed and a time) unless a word asks
    const probe = createRig({ seed, force: { shot: null, cut: false, fly: 'now', ...ASKED?.camera } });
    const director = createDirector();
    director.state.seed = Number(seed);
    const values = new Features().values;
    const steps = Math.max(1, Math.round(t * FRAME_STEPS_PER_S));
    const was = layers.seed;
    const wasWorld = layers.asked ?? layers.world;
    // the still's own colour pair is the eased pair before the layers are built: a world's pick reads it, and no earlier frame may set it
    const stillPalette = forcedPalette(ASKED?.pal, `seed ${seed}`) ?? paletteOf(null, { title: `seed ${seed}`, artist: '' });
    layers.ctx.u.baseA.set(stillPalette[0]);
    layers.ctx.u.baseB.set(stillPalette[1]);
    layers.ctx.u.baseAccent?.set(stillPalette[2]);
    layers.ctx.u.baseBase?.set(stillPalette[3]);
    // the monolith's glass/opaque wear follows `atmo.wfx`, which the atmosphere's build sets from its own word (the live budget's, kept from the last update), so the still gives it its own budget's first
    layers.list?.find((l) => l.name === 'atmosphere')?.setWfx((onCanvas ? budget : createBudget()).wfx !== false);
    // built first: the land layer sets the seed's terrain then, and the probe's camera flies
    // over it
    const stillBudget = budgetView(onCanvas ? budget : createBudget());
    stillSpan(stillBudget, () => { // a still's tunnel kind is picked from its own budget, never the live frames' or the governor's; a throw in the span leaves no still budget set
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
        ...(onCanvas ? { stillAt: t } : null), // the light rig's held blackout cue is a function of the still's time
        ...stillTransition(t), // `{ vj }` for a forced transition, nothing else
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
      for (let waited = 0; post?.zoomProbe?.ready === false && waited < SMAA_WAIT_MS; waited += SMAA_POLL_MS) {
        await new Promise((resolve) => setTimeout(resolve, SMAA_POLL_MS));
      }
      // what a compile still makes is not drawn (all of the picture may wait for it): the still waits for those that run, and is drawn again
      // when its own draw began one
      for (let waited = 0; ;) {
        for (; isCompiling(run.gpu.renderer) && waited < SMAA_WAIT_MS; waited += SMAA_POLL_MS) await new Promise((resolve) => setTimeout(resolve, SMAA_POLL_MS));
        // twice: the post chain's second frame is the settled one
        layers.draw();
        layers.draw();
        if (!isCompiling(run.gpu.renderer) || waited >= SMAA_WAIT_MS) break;
      }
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
      still: (seed, t) => (vjAsked?.warp === 'ink' ? inkStill(seed, t) : frameFor(seed, t, true)),
      slowStart: () => feed.vj.start.k, // the slow-start pace the VJ uses now: for the checks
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
      // for the checks: the layers' context, whose `world` holds the hooks and `chain` takes them
      layerCtx: () => run.layers?.ctx ?? null,
      // for the checks: make a world ahead as the VJ's `vj-prepare` does, and whether it is still compiling
      prepare: (kind, seed) => { run.layers?.prepare?.(kind, seed); return run.layers !== null; },
      waiting: (kind, seed) => run.layers?.waiting?.(seed, kind) === true,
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
        river: run.layers?.ctx?.river?.pattern() ?? null,
        fly: { ...rig.fly(), v: rig.flightV() },
        bloomIds: run.layers?.ctx?.chain?.bloomIds ?? [],
        coldTakes: run.layers?.ctx?.chain?.coldTakes ?? 0, // world hooks the chain took with no pipeline made ahead
        world: run.layers ? { kind: run.layers.world ?? 'ground', off: [...(run.layers.hiddenByWorld ?? [])], builds: run.layers.builds ?? null } : null,
        light: run.layers?.ctx?.lightRig?.()?.state.cues ?? null,
        vj: vjAsked?.off ? null : vjView(run.last?.vj ?? null, memory),
        patch: run.last?.patch?.live ? run.last.patch.words() : null,
        rhythm: feed.rhythm ? rhythmWords(feed.rhythm) : null,
        visit: { at: feed.director.state.world, set: feed.director.state.set }, // the scene's number
        seen: seenOf(run.layers?.ctx ?? null, vjView(run.last?.vj ?? null, memory)),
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
