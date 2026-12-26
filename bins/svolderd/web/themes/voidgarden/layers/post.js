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

import { ASKED } from '../debug.js';
import {
  EFFECTS, AA, FOCUS_DEFAULT, REST_EPS, aaLevelOf, createMix, cueOf, createPost, eventsOf, grooveOf, levelsOf,
} from '../tsl/post.js';
import { createLens, detailOf, prepareAhead } from './lens.js'; // 0.44.0 5.2b hook, 0.46.0 3.1 hook (detailOf)
import { writeForms } from '../tsl/lens-forms.js'; // 0.46.0 3.1 hook
import { moshFx } from './lens-looks.js'; // 0.44.0 5.3 hook
import { planOfLevels } from '../tsl/lens-plans.js'; // 0.44.0 1.2 hook
import { createGlyphFeed } from './glyph-lens.js'; // 0.44.0 5.2 hook
import { createCadence } from '../vj/cadence.js'; // 0.46.0 1.1 hook
import { createBands, seedOfForm } from './bands.js'; // 0.46.0 3.4 hook
const HELD_LIFE_S = 0.6; // 0.46.0 3.4 hook (the barcode accent's life)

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

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const ease = (dt, rate) => 1 - Math.exp(-dt * rate);

/**
 * The accents' gate and envelopes. A request must pass, in order: not Calm, not muted, 0.1 s since
 * the last accent of the same kind. No flash limit: the music's rate sets how often they fire.
 */
export function createAccents({ cadence = null } = {}) { // 0.46.0 1.1 hook
  const active = {};
  const state = { lastAt: {}, turn: 0, fires: 0, ca: 0, seed0: 0 }; // 0.46.0 3.4 hook (seed0: the track's own start of the accents' seeds)

  function fire(kind, {
    t, dur = 1, k = 1, calm = false, mute = false,
  }) {
    if (calm || mute || t - (state.lastAt[kind] ?? -Infinity) < ACCENT_GAP_S) return false;
    state.lastAt[kind] = t;
    state.fires++;
    active[kind] = { age: 0, dur: clamp(dur, DUR.min, DUR.max), k, seed: (state.seed0 + state.fires * 0.61803398875) % 1 }; // 0.46.0 3.4 hook
    return true;
  }
  cadence?.attach(fire, FAMILIES); // 0.46.0 1.1 hook

  /** The next accent of `section`'s family. */
  function next(section, { entry = false, bpm = 120, ...rest }) {
    const family = FAMILIES[section] ?? FAMILIES.build;
    const kind = cadence ? cadence.turn(family, state, entry) : family[state.turn++ % family.length]; // 0.46.0 1.1 hook
    if (!kind) return false; // 0.46.0 1.1 hook
    const beats = section === 'drop' ? (entry ? 2 : 1) : section === 'build' ? 2 : 4;
    return fire(kind, { ...rest, dur: (beats * 60) / bpm, k: entry ? 1 : 0.8 });
  }

  return {
    fire,
    state,
    cadence, // 0.46.0 1.1 hook
    /** The running accent of `kind` (`{ age, dur, seed }`: the seed is its own, kept while it runs) or null. */
    running: (kind) => active[kind] ?? null, // 0.46.0 3.4 hook
    /** Nothing active, nothing counted: a seed's start. */
    reset(seed) { // 0.46.0 1.1 hook
      for (const kind of Object.keys(active)) delete active[kind];
      Object.assign(state, { lastAt: {}, turn: 0, fires: 0, ca: 0, seed0: (((Number(seed) || 0) * 0.7548776662) % 1 + 1) % 1 }); // 0.46.0 3.4 hook
      cadence?.reset(seed); // 0.46.0 1.1 hook
    },
    /** The director's events of a step: a section's entry, a peak, a bar's start and a drop's
     * off-beats call for an accent from the section's family; a hat in a drop for the barcode;
     * a peak that flashes kicks the chromatic split. */
    onEvents(events, { section = 'build', bpm = 120, ...rest } = {}) {
      cadence?.onEvents(events, section, bpm, rest); // 0.46.0 1.1 hook
      for (const e of events) {
        if (e.type === 'section') {
          // a drop's entry the director marked as no flash (Motion not Full): no accent
          if (e.section === 'drop' && e.flash === false) continue;
          next(e.section ?? section, { entry: true, bpm, ...rest });
        } else if (e.type === 'peak') {
          if (e.flash === true && !rest.calm) state.ca = 1;
          // an explore peak asked for while Motion is not Full carries flash false: no accent
          if (e.flash !== false) next(section, { bpm, ...rest });
        } else if (e.type === 'beat') {
          const beat = e.beat ?? 0;
          const bar = Math.floor(beat / 4);
          const start = beat % 4 === 0
            && (section === 'drop' || bar % 4 === 0
              || (section === 'build' && (bar % 2 === 0 || bar % 16 >= 12)));
          const offbeat = section === 'drop' && beat % 4 === 2 && bar % 2 === 1;
          if (start || offbeat) next(section, { bpm, ...rest });
        } else if (e.type === 'hat' && section !== 'intro' && e.amp > 0.5) {
          if (!cadence || cadence.barcode(rest.t, 0.6)) fire('barcode', { ...rest, dur: 0.6, k: 0.8 }); // 0.46.0 1.1 hook
        }
      }
    },
    /** Move the envelopes `dt` seconds on. */
    step(dt) {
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

/** The layer factory. */
export const postLayer = (ctx) => {
  const {
    T, S, scene, camera, gpu, lib, u,
  } = ctx;
  const object = new T.Group();
  const post = createPost({
    T, S, lib, u, scene, camera, renderer: gpu.renderer, atlas: ctx.atlas, // 0.44.0 5.2 hook
  });
  gpu.drawTargets = () => (object.visible ? post.sceneTargets : null);
  ctx.held = post.held; // 0.43.0 3.5 hook (the objects layer's TV sets read the held frame)
  ctx.air = post.air; // 0.46.0 2.5 hook (the air layer writes the haze's numbers and the shafts' pass)
  ctx.chainTextures = { get bloom() { return post.bloomTexture; } }; // 0.44.0 5.1 hook (the overlay passes read the bloom)
  Object.defineProperties(ctx.chainTextures, { depth: { get: () => (object.visible ? post.depthTexture : null) }, prev: { get: () => post.prevTexture }, exposure: { get: () => post.uniforms.exposure }, historyOn: { get: () => post.historyOn } }); // 0.44.0 5.6 hook, 0.46.0 2.5 hook (depth: the air pass reads the scene's depth; the blur pass: the scene pass's copy, the exposure, whether it is kept)
  const accents = createAccents({ cadence: createCadence() }); // 0.46.0 1.1 hook
  const bands = createBands(); // 0.46.0 3.4 hook
  const heldBarcode = { age: 0, dur: 1, seed: 0 }; // 0.46.0 3.4 hook
  const lens = createLens();
  ctx.lensState = lens.state; // 0.44.0 1.5 hook (the cover lens sits in slot 1's shape)
  ctx.lensSlots = lens.slots; // 0.46.0 1.1 hook (an overlay pass gives way to an extra lens)
  const mix = createMix();
  const sphere = { x: 0.5, y: 0.5, r: 0.12 };
  const spot = new T.Vector3();
  // the lens director's input, one object for every frame (nothing per frame allocates)
  const lensIn = {
    section: 'build', bpm: 120, energy: 0.5, flat: 0.2, flux: 0, entered: false, bar: false,
    calm: false, mute: false, kick: 0, sphere: null, vj: null, events: null, rung: 3, bass: 0.3, mid: 0.3, detail: 1, t: 0, // 0.46.0 3.1 hook (bass, mid, detail, t)
  };
  const lensPlan = new Int8Array(3); // 0.44.0 1.2 hook
  const glyphFeed = createGlyphFeed(); // 0.44.0 5.2 hook
  const glyphIn = { live: false, level: 1, events: null, title: null, artist: null, sd: -1 }; // 0.44.0 5.2 hook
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
  ctx.chain = { // 0.43.0 2.1 hook
    applyWorld: () => post.setWorld(ctx.world?.post ?? null),
    /** Compile what `draw` would draw, in line with the renderer's other compiles (unless `wanted()` says no by then): a promise. */
    compile: (draw, wanted = null) => post.air.compile(draw, wanted),
    warmLate: () => post.warmLate(),
    warmWorld: (hook) => post.warmWorld(hook), // 0.44.0 1.4 hook
    releaseWorld: () => post.releaseWorld(), // 0.44.0 1.4 hook
    dissolve: (state) => post.setDissolve(state),
    /** The lenses the last frame drew at once (slot 1 and the extra slots with a strength). */
    get lenses() { return post.lensesDrawn; },
    get coldTakes() { return post.coldTakes; }, // 0.44.0 G1c hook
    get bloomIds() { return post.bloomIds; }, // 0.44.0 G1c hook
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
      accents.reset(seed); // 0.46.0 1.1 hook
      bands.reset(); // 0.46.0 3.4 hook
      lens.reset(seed);
      glyphFeed.step(0, { live: false }); // 0.44.0 5.2 hook
      if (ASKED?.force) lens.force(ASKED.force.style, ASKED.force.shape, ASKED.force.pure);
      lens.want(ASKED?.lenses ?? 0); // 0.43.0 3.2 hook
      lens.holdMorph(ASKED?.formMorph === true); // 0.46.0 3.1 hook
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
      accents.onEvents(events, {
        section: groove.section,
        bpm: groove.bpm,
        t: frame.t,
        calm,
        mute: frame.cues?.mute ?? rig.frost > 0.5,
      });
      accents.step(dt);
      bands.onEvents(events, calm || (frame.cues?.mute ?? rig.frost > 0.5) || Boolean(frame.cues?.pause)); // 0.46.0 3.4 hook (no beat is counted in Calm, muted or paused)
      bands.step(dt); // 0.46.0 3.4 hook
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
      if (at && cam && !(at.size <= 0)) { // 0.46.0 3.6 hook (a centre of size 0 is no centre: the slab through its rest)
        spot.set(at.x, at.y, at.z).project(cam);
        const dist = Math.hypot(at.x - cam.position.x, at.y - cam.position.y, at.z - cam.position.z);
        focus.goal = dist;
        sphere.x = spot.x * 0.5 + 0.5;
        sphere.y = spot.y * 0.5 + 0.5;
        sphere.r = clamp(
          (0.5 * (at.size ?? 1) * SPHERE_SCALE) / (dist * Math.tan((cam.fov * Math.PI) / 360)),
          0.04, 0.4,
        );
        placed = sphere;
      }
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
      lensIn.calm = calm;
      lensIn.mute = (frame.cues?.mute ?? rig.frost > 0.5) || Boolean(frame.cues?.pause);
      lensIn.kick = groove.kick;
      lensIn.sphere = placed;
      lensIn.vj = frame.vj ?? null; // 0.43.0 1.7 hook
      lensIn.events = events; // 0.43.0 1.7 hook
      lensIn.rung = budget?.lenses ?? 3;
      lensIn.bass = rig.bass ?? 0.3; // 0.46.0 3.1 hook
      lensIn.mid = rig.mid ?? 0.3; // 0.46.0 3.1 hook
      lensIn.detail = detailOf(ctx.world?.kind); // 0.46.0 3.1 hook
      lensIn.t = frame.t ?? 0; // 0.46.0 3.1 hook
      lens.step(dt, lensIn);
      writeForms(post.uniforms.lens.form, lens.state, lens.slots); // 0.46.0 3.1 hook
      // 0.44.0 5.2 hook: the text lens's live feed (title and artist letters, the snare's slip, the drop's sweep): a frame with no VJ (a still) carries none; a moment that stops time (dt 0) holds them
      glyphIn.live = frame.vj != null; // 0.44.0 5.2 hook
      glyphIn.level = frame.vj?.level ?? 1; // 0.44.0 5.2 hook
      glyphIn.events = events; // 0.44.0 5.2 hook
      glyphIn.title = frame.track?.headline ?? null; // 0.44.0 5.2 hook
      glyphIn.artist = frame.track?.artist ?? null; // 0.44.0 5.2 hook
      glyphIn.sd = lens.state.name === 'type' ? lens.state.sd : lens.slots[0].name === 'type' ? lens.slots[0].sd : lens.slots[1].name === 'type' ? lens.slots[1].sd : -1; // 0.46.0 3.2 hook
      glyphFeed.step(dt, glyphIn); // 0.44.0 5.2 hook
      post.uniforms.lens.glyph.set(glyphFeed.state, glyphFeed.text); // 0.44.0 5.2 hook
      levels = levelsOf({
        u: rig,
        groove,
        mix: mix.state,
        accents: accents.levels(),
        signal,
        lens: lens.state,
        lenses: lens.slots ?? null, // 0.43.0 3.1 hook (slots 2 and 3, filled by the lens director)
        lensRung: lens.drawRung(budget?.lenses ?? 3),
        budget: budget ?? { grit: true, bloom2: true },
        calm,
        off,
        cue: cueOf(ctx.env?.exposure?.value ?? 1, ASKED?.light), // 0.46.0 2.3 hook (the light rig's blackout pop, sky.js: in the exposure only under `light:blackout`)
      });
      // 0.46.0 3.4 hook (the side bands' rectangles; the `bands:` word holds the barcode on in a form, its life over the accent's own 0.6 s of time, looping)
      const held = ASKED?.bands ?? -1;
      if (held >= 0) {
        heldBarcode.seed = seedOfForm(held & 3, held > 3);
        heldBarcode.age = (frame.t / HELD_LIFE_S) % 1;
        levels.strengths.barcode = budget?.grit === false || off.has('barcode') ? 0 : 1;
      }
      levels.bands = bands.fill(held >= 0 ? heldBarcode : accents.running('barcode'), levels.lens, levels.lenses);
      if (ASKED?.dof != null) levels.strengths.dof = ASKED.dof; // 0.46.0 2.3 hook (`?vg-debug=dof:1`)
      // the shares first: the update sizes the bloom's texel steps by them
      post.setBack(budget?.back ?? 1);
      post.setPost(budget?.post ?? 1);
      // the black hole's lens (0.41.0 3.4 fix 1 hook): where the objects layer put it this frame
      const bh = ctx.lensHole;
      post.uniforms.hole.r.value = bh?.on ? bh.r : 0;
      if (bh?.on) post.uniforms.hole.c.value.set(bh.x, bh.y);
      // the live VJ's state (a still, or a frame of a seed, carries none: neutral) and the drift level
      post.setDrift(budget?.drift ?? 1);
      post.setVj(frame.vj ?? null, frame); // 0.43.0 1.4 hook
      post.update(levels, accents.seed);
      // 0.44.0 1.2 hook: the lens composite of the lenses drawn now is built and compiled from their pick on
      planOfLevels(levels, lensPlan); // 0.44.0 1.2 hook
      if (lensPlan[0] >= 0 || lensPlan[1] >= 0 || lensPlan[2] >= 0) post.prepareLens(lensPlan); // 0.44.0 1.2 hook
      prepareAhead(post, lens.next, budget, off); // 0.44.0 5.2b hook
      post.setHistory(Boolean(budget?.grit ?? true) && !off.has('mosh'));
      post.uniforms.lens.looks.fx.value = moshFx(budget, off) ? 1 : 0; // 0.44.0 5.3 hook (datamosh reads the kept picture, as the chain keeps it)
      post.setBloom2(Boolean(budget?.bloom2 ?? true) && !off.has('halation'));
      // the depth of field follows the hero's distance (the first frame of a seed starts on it)
      focus.now = focus.now === null ? focus.goal : focus.now + (focus.goal - focus.now) * ease(dt, FOCUS_RATE);
      post.setDof(levels.strengths.dof > REST_EPS, focus.now);
      // `?vg-debug=aa:none|fxaa|smaa` holds the edge smoothing whatever the budget says (SMAA still only where it can run) // 0.46.0 2.3 hook
      post.setAa(ASKED?.aa ? AA[ASKED.aa === 'none' ? 'off' : ASKED.aa] : aaLevelOf(budget, off), budget?.smaaable === true || ASKED?.aa === 'smaa');

    },
    /** The canvas changed size: the chain's size uniforms and history follow, at the last
     * levels. */
    refit() {
      if (levels) post.update(levels, accents.seed);
    },
    dispose() {
      ctx.render = null;
      ctx.chain = null; // 0.43.0 2.1 hook
      gpu.drawTargets = null;
      post.dispose();
    },
  };
};

export { EFFECTS };
