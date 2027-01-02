/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's post layer: it installs the post chain (tsl/post.js) as the frame's render and moves
// its strengths each frame from the rig, the director's mix, the signal cues and the accents. The
// accents (the barcode strips, the datamosh, the pixel sort, the VHS tracking, and the anamorphic
// flare) are short bursts the section's music calls for; there is no flash limit (a party screen), so
// every one the music calls for fires on Full; none fires in Calm or while muted, and one kind never
// restarts within 0.1 s of itself (its 0.09 s rise must read, else it blurs into mush); different kinds
// (a hat's barcode beside a peak's mosh) play together.
//
//   FAMILIES                      the accents a section draws from
//   createAccents()               `fire(kind, options)`, `onEvents(events, options)`, `step(dt)`,
//                                 `levels()`: the accents' gate and envelopes
//   postLayer(ctx)                the layer factory; the layer carries `levels()`, `accents`, `lens`
//                                 (the lens director, layers/lens.js; `setLens(style, shape)` keeps
//                                 one on, as `?vg-debug=lens:ikeda,shape:ring` does),
//                                 `setEffectsOff(names)` and `post` for the checks. The frame it is
//                                 handed carries the director's `events`, `director`, `section`,
//                                 `cues`, and the live VJ's `V` as `vj` (none: neutral).

import { restAccents } from './zoom.js';
import { ASKED } from '../debug.js';
import {
  EFFECTS, AA, FOCUS_DEFAULT, REST_EPS, aaLevelOf, createMix, cueOf, createPost, eventsOf, grooveOf, levelsOf,
} from '../tsl/post.js';
import { createLens, detailOf, prepareAhead } from './lens.js';
import { writeMosaic } from '../tsl/lens-mosaic.js';
import { writePanes } from '../tsl/lens-panes.js';
import { writeForms } from '../tsl/lens-forms.js';
import { moshFx } from './lens-looks.js';
import { planOfLevels } from '../tsl/lens-plans.js';
import { createGlyphFeed } from './glyph-lens.js';
import { createCadence } from '../vj/cadence.js';
import { PASSES } from '../vj/drop-room.js';
import { codeOf, createBands, playing, seedOfForm } from './bands.js'; // codeOf, playing
import { clamp, near as ease } from '../num.js';

const HELD_LIFE_S = 0.6; // the barcode accent's life

/** The accents a section draws from, in turn (a drop draws two). */
export const FAMILIES = Object.freeze({
  intro: ['flare'],
  build: ['vhs', 'mosh'],
  drop: ['mosh', 'vhs', 'sort', 'flare'],
  break: ['vhs', 'flare'],
});

/** The sphere's radius in world units per hero size (its lattice's reach): the lens ring's inner size. */
const SPHERE_SCALE = 1;

/** The least time between two accents of one kind (look: the rise of one), and the length bounds of one, seconds. */
export const ACCENT_GAP_S = 0.1;
const DUR = { min: 0.3, max: 2 };
/** How fast the chromatic kick of a peak decays, per second. */
const CA_DECAY = 3;
/** The envelope's rise, seconds. */
const RISE_S = 0.09;

/** How fast the depth of field's focus follows the hero's distance, per second. */
const FOCUS_RATE = 2;

/**
 * The accents' gate and envelopes. A request must pass, in order: not Calm, not muted, 0.1 s since
 * the last accent of the same kind. No flash limit: the music's rate sets how often they fire.
 */
export function createAccents({ cadence = null } = {}) {
  const active = {};
  let clearedFor = 0; // the drop (vj/drop-room.js) the glitch bursts made way for
  /** Whether a drop's room keeps `kind` away: the bursts, not the light (the flare, the strips at the edge). */
  const keeps = (room, kind) => Boolean(room) && (room.alone || room.coming) && PASSES[kind] !== 'light';
  const state = { lastAt: {}, turn: 0, fires: 0, ca: 0, seed0: 0 }; // seed0: the track's own start of the accents' seeds

  function fire(kind, {
    t, dur = 1, k = 1, calm = false, mute = false, room = null,
  }) {
    if (calm || mute || keeps(room, kind) || t - (state.lastAt[kind] ?? -Infinity) < ACCENT_GAP_S) return false;
    state.lastAt[kind] = t;
    state.fires++;
    active[kind] = { age: 0, dur: clamp(dur, DUR.min, DUR.max), k, seed: (state.seed0 + state.fires * 0.61803398875) % 1 };
    return true;
  }
  cadence?.attach(fire, FAMILIES);

  /** The next accent of `section`'s family. */
  function next(section, { entry = false, bpm = 120, ...rest }) {
    const family = FAMILIES[section] ?? FAMILIES.build;
    const kind = cadence ? cadence.turn(family, state, entry) : family[state.turn++ % family.length];
    if (!kind) return false;
    const beats = section === 'drop' ? (entry ? 2 : 1) : section === 'build' ? 2 : 4;
    return fire(kind, { ...rest, dur: (beats * 60) / bpm, k: entry ? 1 : 0.8 });
  }

  return {
    fire,
    state,
    cadence,
    /** The running accent of `kind` (`{ age, dur, seed }`: the seed is its own, kept while it runs) or null. */
    running: (kind) => active[kind] ?? null,
    /** Nothing active, nothing counted: a seed's start. */
    reset(seed) {
      for (const kind of Object.keys(active)) delete active[kind];
      Object.assign(state, { lastAt: {}, turn: 0, fires: 0, ca: 0, seed0: (((Number(seed) || 0) * 0.7548776662) % 1 + 1) % 1 });
      cadence?.reset(seed);
    },
    /** The director's events of a step: a section's entry, a peak, a bar's start and a drop's
     * off-beats call for an accent from the section's family; a hat in a drop for the barcode;
     * a peak that flashes kicks the chromatic split. */
    onEvents(events, { section = 'build', bpm = 120, ...rest } = {}) {
      cadence?.onEvents(events, section, bpm, rest);
      for (const e of events) {
        if (e.type === 'section') {
          // a drop's entry the director marked as no flash (Motion not Full): no accent
          if (e.section === 'drop' && e.flash === false) continue;
          next(e.section ?? section, { entry: true, bpm, ...rest });
        } else if (e.type === 'peak') {
          if (e.flash === true && !rest.calm) state.ca = 1;
          // an explore peak asked for while Motion is not Full carries flash false: no accent
          // (the one asked for from the page comes at once, whatever a drop leaves room for)
          if (e.flash !== false) next(section, { bpm, ...rest, room: e.explore === true ? null : rest.room });
        } else if (e.type === 'beat') {
          const beat = e.beat ?? 0;
          const bar = Math.floor(beat / 4);
          const start = beat % 4 === 0
            && (section === 'drop' || bar % 4 === 0
              || (section === 'build' && (bar % 2 === 0 || bar % 16 >= 12)));
          const offbeat = section === 'drop' && beat % 4 === 2 && bar % 2 === 1;
          if (start || offbeat) next(section, { bpm, ...rest });
        } else if (e.type === 'hat' && section !== 'intro' && e.amp > 0.5) {
          if (!cadence || cadence.barcode(rest.t, 0.6)) fire('barcode', { ...rest, dur: 0.6, k: 0.8 });
        }
      }
    },
    /** Move the envelopes `dt` seconds on; `room` the drop's (vj/drop-room.js): the bursts on show are gone on its hit. */
    step(dt, room = null) {
      if (room?.alone && room.no !== clearedFor) {
        clearedFor = room.no;
        for (const kind of Object.keys(active)) if (keeps(room, kind)) delete active[kind];
      }
      for (const kind of Object.keys(active)) {
        active[kind].age += dt;
        if (active[kind].age > active[kind].dur) delete active[kind];
      }
      state.ca *= Math.exp(-dt * CA_DECAY);
    },
    /** The level of each accent now (0 to 1): a rise of 0.09 s, a fall over 40 % of its length. */
    levels() {
      const out = {
        barcode: 0, mosh: 0, vhs: 0, sort: 0, flare: 0, ca: state.ca,
      };
      for (const [kind, a] of Object.entries(active)) {
        out[kind] = Math.min(1, a.age / RISE_S)
          * Math.min(1, (a.dur - a.age) / Math.max(0.12, a.dur * 0.4)) * a.k;
      }
      return out;
    },
    /** A number in [0, 1) that changes with each accent, for the barcode's and the sort's
     * pattern. */
    get seed() { return (state.fires * 0.61803398875) % 1; },
  };
}

/** Whether a lens shows the picture's edges (the city then draws fewer, larger lit areas). */
const traces = (l) => l.on === true && l.name === 'neon' && l.amt > 0;

/** The layer factory. */
export const postLayer = (ctx) => {
  const {
    T, S, scene, camera, gpu, lib, u,
  } = ctx;
  const object = new T.Group();
  const post = createPost({
    T, S, lib, u, scene, camera, renderer: gpu.renderer, atlas: ctx.atlas,
  });
  gpu.drawTargets = () => (object.visible ? post.sceneTargets : null);
  ctx.held = post.held; // the objects layer's TV sets read the held frame
  ctx.air = post.air; // the air layer writes the haze's numbers and the shafts' pass
  ctx.chainTextures = { get bloom() { return post.bloomTexture; } }; // the overlay passes read the bloom
  Object.defineProperties(ctx.chainTextures, { depth: { get: () => (object.visible ? post.depthTexture : null) }, prev: { get: () => post.prevTexture }, exposure: { get: () => post.uniforms.exposure }, historyOn: { get: () => post.historyOn } }); // depth: the air pass reads the scene's depth; the blur pass: the scene pass's copy, the exposure, whether it is kept
  Object.defineProperty(ctx.chainTextures, 'scene', { get: () => (object.visible ? post.sceneTexture : null) });
  const accents = createAccents({ cadence: createCadence() });
  const bands = createBands();
  const heldBarcode = { age: 0, dur: 1, seed: 0 };
  const lens = createLens();
  ctx.lensState = lens.state; // the cover lens sits in slot 1's shape
  ctx.lensSlots = lens.slots; // an overlay pass gives way to an extra lens
  const mix = createMix();
  const sphere = { x: 0.5, y: 0.5, r: 0.12 };
  const spot = new T.Vector3();
  // the lens director's input, one object for every frame (nothing per frame allocates)
  const lensIn = {
    section: 'build', bpm: 120, energy: 0.5, flat: 0.2, flux: 0, entered: false, bar: false,
    calm: false, mute: false, kick: 0, sphere: null, vj: null, events: null, rung: 3, bass: 0.3, mid: 0.3, detail: 1, t: 0, // bass, mid, detail, t
    rhythm: null, aspect: 1.6,
  };
  const lensPlan = new Int8Array(3);
  const pixels = new T.Vector2();
  /** The mosaic's tiles, in whole pixels of the picture's size, and the panes (after the chain's update, which takes it). */
  const tileFrame = { w: 1, h: 1, colours: [u.colA.value, u.colB.value, u.colAccent.value] };
  function layTiles() {
    const { res, lens: to } = post.uniforms;
    tileFrame.w = res.value.x;
    tileFrame.h = res.value.y;
    writeMosaic(to.mosaic, lens.state, lens.slots, tileFrame);
    writePanes(to.mosaic, lens.state, lens.slots, tileFrame);
  }
  const glyphFeed = createGlyphFeed();
  // the contrast's input, one object for every frame; `fresh` until a scene's first picture has had it
  const contrastIn = { on: true, one: 0, dt: null, fresh: true };
  const glyphIn = { live: false, level: 1, events: null, title: null, artist: null, sd: -1 };
  const seen = { peak: 0 };
  const focus = { now: null, goal: FOCUS_DEFAULT };
  const signal = { vhs: 0, block: 0, sort: 0 };
  let off = new Set();
  let levels = null;

  ctx.render = () => {
    if (object.visible) post.render();
    else gpu.render(scene, camera);
  };
  // the world's post hook (worlds/index.js `ctx.world.post`): the runtime tells the chain after a world's build
  ctx.chain = {
    applyWorld: () => post.setWorld(ctx.world?.post ?? null),
    /** Compile what `draw` would draw, in line with the renderer's other compiles (unless `wanted()` says no by then): a promise. */
    compile: (draw, wanted = null) => post.air.compile(draw, wanted),
    // (a budget without the worlds' own effects, a phone's, leaves next to no world with a post hook)
    warmLate: () => post.warmLate(ctx.budgetWfx !== false),
    warmWorld: (hook) => post.warmWorld(hook),
    releaseWorld: () => post.releaseWorld(),
    dissolve: (state) => post.setDissolve(state),
    windows: (state) => post.setWindows(state),
    get windowsReady() { return post.windowsReady; },
    wayOut: (state) => post.setWayOut(state),
    get wayOutReady() { return post.wayOut?.ready === true; },
    zoom: (state) => post.setZoom(state),
    /** For the checks: the contrast's numbers of the last draw (a promise). */
    contrast: () => post.contrast.read(),
    get zoomReady() { return post.zoomReady; },
    get zoomProbe() { return post.zoomProbe; },
    ink: (state, quality) => post.setInk(state, quality),
    get inkPass() { return post.inkPass; },
    /** The lenses the last frame drew at once (slot 1 and the extra slots with a strength). */
    get lenses() { return post.lensesDrawn; },
    get coldTakes() { return post.coldTakes; },
    get bloomIds() { return post.bloomIds; },
  };

  return {
    name: 'post',
    group: 'post',
    object,
    post,
    accents,
    lens,
    /** Keep a lens style and shape on (names of layers/lens.js), or `null` for the music's choice. */
    setLens(style, shape, pure = false, anchor = null) {
      lens.force(style, shape, pure, anchor);
    },
    /** A seed's start: nothing carried over from the frames before it. */
    build(seed = 0) {
      contrastIn.fresh = true;
      accents.reset(seed);
      bands.reset();
      lens.reset(seed);
      glyphFeed.step(0, { live: false });
      if (ASKED?.force) lens.force(ASKED.force.style, ASKED.force.shape, ASKED.force.pure);
      lens.want(ASKED?.lenses ?? 0);
      lens.holdMorph(ASKED?.formMorph === true);
      mix.reset();
      seen.peak = 0;
      focus.now = null;
      Object.assign(signal, { vhs: 0, block: 0, sort: 0 });
    },
    /** The effects (names of `EFFECTS`) left out, for the bisect. */
    setEffectsOff(names) {
      off = new Set(names);
    },
    /** The strengths of the last frame: `{ strengths, exposure }`. */
    levels: () => levels,
    update(frame) {
      const { u: rig, dt = 0, budget } = frame;
      const groove = grooveOf(frame);
      const calm = rig.calm > 0.5;
      const events = eventsOf(ctx, frame, seen);
      // what the lenses, the bands and the text lens hear: their cable's hits, when they have one
      const glass = frame.glass?.cabled ? frame.glass : null;
      const glassEvents = glass?.events ?? events;
      // no accent of the section's joins a passage or the clean bars after it
      if (!frame.rhythm?.hush) accents.onEvents(events, {
        section: groove.section,
        bpm: groove.bpm,
        t: frame.t,
        calm: calm || ctx.fold?.rests === true,
        mute: frame.cues?.mute ?? rig.frost > 0.5,
        room: frame.vj?.room ?? null,
      });
      accents.step(dt, frame.vj?.room ?? null);
      bands.onEvents(glassEvents, calm || (frame.cues?.mute ?? rig.frost > 0.5) || Boolean(frame.cues?.pause)); // no beat is counted in Calm, muted or paused
      bands.step(dt);
      mix.step(dt, groove.section);
      // the weak link's slow level, and the link drop's block and sort that fade after it
      signal.vhs += ((rig.static > 0.05 ? 1 : 0) - signal.vhs) * ease(dt, 2);
      if (rig.tear > 0.5) {
        signal.block = 1;
        signal.sort = Math.max(signal.sort, 0.8);
      } else {
        signal.block *= Math.exp(-dt * 4);
      }
      signal.sort *= Math.exp(-dt * 2.2);
      // the sphere's place in the picture (y up, its radius in screen heights), for the lens's ring
      const at = ctx.hero?.at;
      const cam = frame.camera;
      let placed = null;
      focus.goal = FOCUS_DEFAULT;
      if (ctx.coverLand?.focus) focus.goal = ctx.coverLand.focus; // the hero waits past the cover's landscape
      if (at && cam && !(at.size <= 0)) { // a centre of size 0 is no centre: the slab through its rest
        spot.set(at.x, at.y, at.z).project(cam);
        const dist = Math.hypot(at.x - cam.position.x, at.y - cam.position.y, at.z - cam.position.z);
        focus.goal = ctx.coverLand?.focus ?? dist;
        sphere.x = spot.x * 0.5 + 0.5;
        sphere.y = spot.y * 0.5 + 0.5;
        sphere.r = clamp(
          (0.5 * (at.size ?? 1) * SPHERE_SCALE) / (dist * Math.tan((cam.fov * Math.PI) / 360)),
          0.04, 0.4,
        );
        placed = sphere;
      }
      // the ball of mirrors near the eye (./arc.js) has the focus
      if (ctx.ballFocus) focus.goal += (ctx.ballFocus.far - focus.goal) * ctx.ballFocus.k;
      lensIn.section = groove.section;
      lensIn.bpm = groove.bpm;
      lensIn.energy = groove.energy;
      lensIn.flat = rig.flat ?? 0.2;
      lensIn.flux = rig.flux ?? 0;
      lensIn.entered = false;
      lensIn.bar = false;
      for (const e of events) {
        if (e.type === 'section') lensIn.entered = true;
        else if (e.type === 'beat' && (e.beat ?? 0) % 4 === 0) lensIn.bar = true;
      }
      lensIn.calm = calm || ctx.fold?.rests === true; // nothing bends the picture while the ground folds
      lensIn.mute = (frame.cues?.mute ?? rig.frost > 0.5) || Boolean(frame.cues?.pause);
      lensIn.kick = glass?.director.groove.kick ?? groove.kick;
      lensIn.sphere = placed;
      lensIn.vj = frame.vj ?? null;
      lensIn.events = glassEvents;
      lensIn.hits = events;
      lensIn.height = gpu.renderer.getDrawingBufferSize(pixels).y;
      lensIn.rung = budget?.lenses ?? 3;
      lensIn.bass = glass?.u.bass ?? rig.bass ?? 0.3;
      lensIn.mid = glass?.u.mid ?? rig.mid ?? 0.3;
      lensIn.detail = detailOf(ctx.world?.kind);
      lensIn.t = frame.t ?? 0;
      lensIn.main = ctx.coverLights?.up === true;
      lensIn.rhythm = frame.rhythm ?? null;
      lensIn.aspect = frame.camera?.aspect ?? 1.6;
      lens.step(dt, lensIn);
      ctx.neonLens = lens.state.name === 'neon' || (lens.slots?.some((s) => s.name === 'neon' && s.strength > 0) ?? false);
      writeForms(post.uniforms.lens.form, lens.state, lens.slots);
      ctx.lensTraces = traces(lens.state) || traces(lens.slots[0]) || traces(lens.slots[1]);
      // the text lens's live feed (title and artist letters, the snare's slip, the drop's sweep): a frame with no VJ (a still) carries none; a moment that stops time (dt 0) holds them
      glyphIn.live = frame.vj != null;
      glyphIn.level = frame.vj?.level ?? 1;
      glyphIn.events = glassEvents;
      glyphIn.title = frame.track?.headline ?? null;
      glyphIn.artist = frame.track?.artist ?? null;
      glyphIn.sd = lens.state.name === 'type' ? lens.state.sd : lens.slots[0].name === 'type' ? lens.slots[0].sd : lens.slots[1].name === 'type' ? lens.slots[1].sd : -1;
      glyphFeed.step(dt, glyphIn);
      post.uniforms.lens.glyph.set(glyphFeed.state, glyphFeed.text);
      levels = levelsOf({
        u: rig,
        groove: frame.tone ?? groove,
        mix: mix.state,
        accents: accents.levels(),
        signal,
        lens: lens.state,
        lenses: lens.slots ?? null, // slots 2 and 3, filled by the lens director
        lensRung: lens.drawRung(budget?.lenses ?? 3),
        budget: budget ?? { grit: true, bloom2: true },
        calm,
        off,
        cue: cueOf(ctx.env?.exposure?.value ?? 1, ASKED?.light), // the light rig's blackout pop, sky.js: in the exposure only under `light:blackout`
      });
      restAccents(levels, ctx.zoomRest, signal);
      const room = ctx.coverLand?.room ?? 1; // the lenses give way to the cover's landscape
      if (room < 1) {
        levels.strengths.lens *= room;
        for (const l of levels.lenses) l.amt *= room;
      }
      // the side bands' rectangles; the `bands:` word holds the barcode on in a form, its life over the accent's own 0.6 s of time, looping
      const held = ASKED?.bands ?? -1;
      if (held >= 0) {
        heldBarcode.seed = seedOfForm(held & 3, held > 3);
        heldBarcode.age = (frame.t / HELD_LIFE_S) % 1;
        levels.strengths.barcode = budget?.grit === false || off.has('barcode') ? 0 : 1;
      }
      // in a passage and the clean bars after it the bands are the rhythm's alone
      const beat = held >= 0 ? null : playing(frame.rhythm);
      if (frame.rhythm?.hush && held < 0) levels.strengths.barcode = beat && beat.amp > 0 && !calm && budget?.grit !== false && !off.has('barcode') ? 1 : 0;
      levels.bands = bands.fill(held >= 0 ? heldBarcode : accents.running('barcode'), levels.lens, levels.lenses, held >= 0 ? null : frame.rhythm,
        held < 0 && Boolean(frame.vj?.room?.clear || frame.vj?.room?.coming));
      // the ball of mirrors near the eye (./arc.js) is what is sharp, as far as the card has depth of field at all
      const sharp = budget?.bloom2 !== false && !off.has('dof') ? ctx.ballFocus : null;
      if (sharp) levels.strengths.dof = Math.max(levels.strengths.dof, sharp.k);
      if (ASKED?.dof != null) levels.strengths.dof = ASKED.dof; // `?vg-debug=dof:1`
      // the shares first: the update sizes the bloom's texel steps by them
      post.setBack(budget?.back ?? 1);
      post.setPost(budget?.post ?? 1);
      // the black hole's lens: where the objects layer put it this frame
      const bh = ctx.lensHole;
      post.uniforms.hole.r.value = bh?.on ? bh.r : 0;
      if (bh?.on) post.uniforms.hole.c.value.set(bh.x, bh.y);
      // the live VJ's state (a still, or a frame of a seed, carries none: neutral) and the drift level
      post.setDrift(budget?.drift ?? 1);
      post.setVj(frame.vj ?? null, frame);
      // `?vg-debug=contrast:off|all|one` holds it; else one colour as far as the VJ's `V.one` says. A still takes its
      // own numbers at once
      const asked = ASKED?.contrast ?? null;
      contrastIn.on = asked !== 'off';
      contrastIn.one = asked === 'one' ? 1 : asked ? 0 : frame.vj?.one ?? 0;
      contrastIn.dt = frame.looping === true ? dt : null;
      post.setContrast(contrastIn);
      contrastIn.fresh = false;
      post.update(levels, beat ? codeOf(frame.rhythm) : accents.seed); // one code for a whole passage
      layTiles();
      // the lens composite of the lenses drawn now is built and compiled from their pick on
      planOfLevels(levels, lensPlan);
      if (lensPlan[0] >= 0 || lensPlan[1] >= 0 || lensPlan[2] >= 0) post.prepareLens(lensPlan);
      prepareAhead(post, lens.next, budget, off);
      if (frame.rhythm) for (const plan of lens.ahead) prepareAhead(post, plan, budget, off);
      post.setHistory(Boolean(budget?.grit ?? true) && !off.has('mosh'));
      post.uniforms.lens.looks.fx.value = moshFx(budget, off) ? 1 : 0; // datamosh reads the kept picture, as the chain keeps it
      post.setBloom2(Boolean(budget?.bloom2 ?? true) && !off.has('halation'));
      // the depth of field follows the hero's distance (the first frame of a seed starts on it)
      focus.now = focus.now === null ? focus.goal : focus.now + (focus.goal - focus.now) * ease(dt, FOCUS_RATE);
      post.setDof(levels.strengths.dof > REST_EPS, focus.now);
      // `?vg-debug=aa:none|fxaa|smaa` holds the edge smoothing whatever the budget says (SMAA still only where it can run)
      post.setAa(ASKED?.aa ? AA[ASKED.aa === 'none' ? 'off' : ASKED.aa] : aaLevelOf(budget, off), budget?.smaaable === true || ASKED?.aa === 'smaa');

    },
    /** The canvas changed size: the chain's size uniforms and history follow, at the last
     * levels. */
    refit() {
      if (!levels) return;
      post.update(levels, accents.seed);
      layTiles();
    },
    dispose() {
      ctx.render = null;
      ctx.chain = null;
      gpu.drawTargets = null;
      post.dispose();
    },
  };
};

export { EFFECTS };
