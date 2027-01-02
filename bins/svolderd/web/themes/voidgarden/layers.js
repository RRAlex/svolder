/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's layer list: which layers draw, in which order, and the context they are built
// with. A layer is a factory `(ctx) => { name, group, object, build(seed), update(frame), late()?,
// dispose() }` (layers/*.js); this module makes the context (the vendored namespaces, the shared
// shading `lib` and `sprites`, the capability bag, the uniform block, the audio buffers, the scene
// and the camera), builds the layers in order under the scene, moves the camera and the uniforms
// from the rig each frame, and hides a layer the bisect switches turned off or the world on show hides
// (worlds/index.js: `ctx.world` holds the land's hooks, the world's body is built after the layers).
//
//   createLayers(gpu, { off, seed, kind, world })
//                                      -> `{ ctx, list, build(seed, kind), update(frame), setOff(names),
//                                          refit(), draw(), readStats(target), dispose(), seed, asked, world,
//                                          builds, hiddenByWorld }`
//                                          (`kind` the world kind built, ground by default; `world` a kind that
//                                          every build takes instead: the address's `world:<kind>`; `asked` the
//                                          kind the last build was asked for, `world` the kind it shows, `builds`
//                                          how many builds there have been)
//                                          (`centre`: the kind the address's `centre:<name>` holds)
//   needsBuild(view, seed, kind)       whether layers whose `seed` and `asked` are `view`'s must be built again
//                                      for `seed` and `kind` (the scene's check each step: a forced `world:<kind>`
//                                      shows that kind whatever is asked, so the kind asked is what it compares)
//   ORDER                             the layer names, in the order they are built and drawn
//   BACKDROP                          the layers drawn at the budget's share of the resolution
//   frameStats(pixels, w, h)          the statistics of a small readback

import { createWave, horizonOf } from './wave.js';
import { createLib } from './tsl/lib.js';
import { createSprites } from './tsl/sprite.js';
import { WORLD_KINDS, createWorldRuntime, moduleOf } from './worlds/index.js';
import { coverLensLayer } from './layers/cover-lens.js';
import { atmosphereLayer } from './layers/atmosphere.js';
import { createGuests } from './proto/guests.js';
import { createMeets } from './proto/meets.js';
import { beaconsLayer } from './layers/beacons.js';
import { floraLayer } from './layers/flora.js';
import { liquidLayer } from './layers/liquid.js';
import { meltLayer } from './layers/melt.js';
import { zoomLayer } from './layers/zoom.js';
import { foldLayer } from './layers/fold.js';
import { coverLandLayer } from './layers/cover-land.js';
import { centreLayer, landsIn } from './layers/centre-host.js'; // the centre piece: kind `sphere` is today's hero
import { journeyCoverLayer } from './layers/journey-cover.js';
import { inkLayer } from './layers/ink.js';
import { letIn } from './proto/mix.js';
import { hostOfWorld, isPlace } from './proto/places.js';
import { caveMouthLayer } from './worlds/cave-mouth.js';
import { landLayer } from './layers/land.js';
import { marksLayer } from './layers/marks.js';
import { objectsLayer } from './layers/objects.js';
import { particlesLayer } from './layers/particles.js';
import { postLayer } from './layers/post.js';
import { riverLayer } from './layers/river.js';
import { skyLayer } from './layers/sky.js';
import { flashLayer } from './layers/flash.js';
import { shaftsLayer } from './layers/shafts.js';
import { blurLayer } from './layers/whipblur.js';
import { veilLayer } from './layers/veil.js';
import { cityLayer } from './layers/city.js';
import { coverLightsLayer } from './layers/cover-lights.js';
import { standLightsLayer } from './layers/stand-lights.js';
import { arcLayer } from './layers/arc.js';
import { dropsLayer } from './layers/drops.js';
import { BACK_LAYER } from './backdrop.js';
import { patternOn } from './tsl/pattern.js';
import { turnedOf } from './tsl/upright.js';
import { LOOKS, TARGET_NAMES, WEATHERS, shownIn } from './vj/patch.js';
import { CABLED, createViews } from './vj/patch-view.js';
import { showOn } from './vj/turns.js';
import { FOV_MAX } from './motion.js';
import { createUnseen } from './layers/unseen.js';

/** The night the scene is drawn on (the page's own ground, #030406). */
const GROUND = '#030406';

/** The factories, in drawing order: the post layer is last. */
const FACTORIES = [
  ['sky', skyLayer], ['land', landLayer], ['river', riverLayer], ['flora', floraLayer],
  ['cavemouth', caveMouthLayer], // the hillside the approach journey flies into
  ['coverland', coverLandLayer], // the cover as a landscape: before what stands on the ground, which goes under with it
  ['melt', meltLayer], // the ground that turns liquid on a drop: it swaps the land's and the flora's materials
  ['beacons', beaconsLayer], ['hero', centreLayer], ['particles', particlesLayer],
  ['marks', marksLayer], ['objects', objectsLayer],
  ['liquid', liquidLayer], // blobs out of the river: a march of its own, only while a visit shows it
  ['cover', journeyCoverLayer],
  ['ink', inkLayer], // ink between two scenes: a pass of the post chain's, only while one is planned or runs
  ['fold', foldLayer], // the ground that folds up through a build: what stands on the land wears bent copies
  ['city', cityLayer],
  ['coverlights', coverLightsLayer], // the lights become the cover; after the city, whose windows it reads
  ['standlights', standLightsLayer], // (the light of the open worlds, on the beat)
  ['arc', arcLayer], // (what the song puts on top, part by part)
  ['drops', dropsLayer], // the wheel of drops round the centre piece: a player of the song's loop
  ['whipblur', blurLayer], // the camera moves' blur pass
  ['coverlens', coverLensLayer],
  ['atmosphere', atmosphereLayer],
  ['shafts', shaftsLayer], // the air: writes the post composite's depth haze and draws the light shafts' pass
  ['flash', flashLayer], // the flash patterns' pass
  ['veil', veilLayer], // a pass over the post chain's picture, as the cover lens
  ['zoom', zoomLayer], // the endless zoom: hands the post chain its pass while a build falls
  ['post', postLayer],
];

/** The layer names, in order. */
export const ORDER = FACTORIES.map(([name]) => name);

/** The backdrop: the layers drawn at the budget's share of the resolution (the post chain's back
 * pass); the hero, the beacons and the particles are drawn at the canvas's own. */
export const BACKDROP = Object.freeze(['sky', 'land', 'river', 'flora', 'cavemouth']);

/** Whether layers (`view`: their `seed` and the kind `asked` of their last build) must be built again. */
export const needsBuild = (view, seed, kind) => seed !== view.seed || kind !== (view.asked ?? view.world);

/** Move `camera` to the rig's `cam` (a frame's final camera: a journey or the timewarp may have widened the rig's
 * lens): the lens never opens past `FOV_MAX`, which the lens and hole maths read. */
export function aimCamera(camera, cam) {
  camera.position.set(cam.x, cam.y, cam.z);
  camera.up.set(0, 1, 0);
  camera.lookAt(cam.lookX, cam.lookY, cam.lookZ);
  camera.rotateZ(cam.roll);
  const fov = Math.min(cam.fov, FOV_MAX);
  if (Math.abs(camera.fov - fov) > 0.01 || camera.aspect !== cam.aspect) {
    camera.fov = fov;
    camera.aspect = cam.aspect;
    camera.updateProjectionMatrix();
  }
  camera.updateMatrixWorld();
}

/**
 * The statistics of a small readback (`pixels`: RGBA bytes, `w` by `h`): the mean of each channel,
 * the mean luminance, how many pixels are lit (luminance over 16), and a checksum of the
 * lit pixels' places.
 */
export function frameStats(pixels, w, h) {
  const sum = [0, 0, 0];
  let lit = 0;
  let luma = 0;
  let places = 0;
  for (let i = 0; i < w * h; i++) {
    const r = pixels[i * 4];
    const g = pixels[i * 4 + 1];
    const b = pixels[i * 4 + 2];
    sum[0] += r;
    sum[1] += g;
    sum[2] += b;
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    luma += l;
    if (l > 16) {
      lit++;
      places = (Math.imul(places, 31) + i) >>> 0;
    }
  }
  const n = w * h;
  return {
    w,
    h,
    mean: sum.map((v) => Number((v / n).toFixed(3))),
    luma: Number((luma / n).toFixed(3)),
    lit,
    places,
  };
}

/**
 * The layers on `gpu` (gpu.js), built for `seed`. `off` is the set of layer names the bisect
 * switches turned off (a hidden layer is not updated).
 */
export function createLayers(gpu, {
  off = new Set(), seed = 0, kind = 'ground', world = null, centre = null, // centre: the debug word's kind
  wfx = true, // the budget's `wfx` at the first build
} = {}) {
  const { T, S } = gpu;
  const lib = createLib(T, S, gpu.tier);
  const sprites = createSprites(T, S, lib);
  const scene = new T.Scene();
  scene.background = new T.Color(GROUND);
  const camera = new T.PerspectiveCamera(55, 1.6, 0.05, 400);
  // the camera sees both the backdrop's layer and the rest's (a plain render draws everything)
  camera.layers.enable(BACK_LAYER);
  const ctx = {
    T, S, gpu, lib, sprites, caps: gpu.caps, scene, camera, u: lib.uniformBlock(),
    audio: lib.audio(), terrain: null,
    render: null,
    centreWord: centre,
    budgetWfx: wfx,
  };
  // each target of the patch bay reads music levels of its own: the shaders take `ctx.u.to.<target>`
  ctx.u.to = lib.levelBlocks(ctx.u, TARGET_NAMES);
  const views = createViews();
  const worlds = createWorldRuntime(ctx);
  ctx.guests = createGuests(ctx);
  ctx.meets = createMeets(ctx);
  ctx.airy = () => worlds.airy;
  const factories = FACTORIES.map(([, factory]) => factory);
  const list = factories.map((factory) => factory(ctx));
  for (const layer of list) {
    if (!layer.object) continue;
    scene.add(layer.object);
    if (BACKDROP.includes(layer.name)) layer.object.traverse((o) => o.layers.set(BACK_LAYER));
  }
  let shownAll = []; // while `showAll` is on: `[object, visible, frustumCulled, layers.mask]` as each was
  let userOff = new Set(off);
  let hidden = userOff;
  // the passes drawn over the post chain's picture (a layer's `over()`), one wrapper, in the layers' order and not the
  // order their first updates came in
  const chainRender = ctx.render;
  if (chainRender) {
    ctx.render = () => {
      chainRender();
      for (let i = 0; i < list.length; i++) if (list[i].over && !hidden.has(list[i].name)) list[i].over();
    };
  }
  let seeded = null;
  let shown = 'ground';
  let asked = 'ground';
  let builds = 0;
  // the build whose still has had its first update
  let met = 0;
  // what the world on show is handed each frame (rewritten in place)
  const worldFrame = {};
  // the last frame the layers were handed (the world made ahead updates once with it: `prepare`)
  let lastFrame = null;
  const centreOf = () => list.find((layer) => layer.name === 'hero')?.centre;
  const cityOf = () => list.find((layer) => layer.name === 'city');
  ctx.centreKind = () => centreOf()?.shown ?? 'sphere'; // (what goes round it has to know whether it has a middle)
  const unseen = createUnseen(ctx, list);
  /** The layers hidden: the bisect switches' and the world's. */
  const hide = () => {
    hidden = new Set(userOff);
    for (const name of worlds.off) hidden.add(name);
    for (const layer of list) if (layer.object) layer.object.visible = !hidden.has(layer.name);
    for (const layer of list) if (hidden.has(layer.name)) layer.hide?.(); // a layer lets go of what it published
  };

  // the colours and the drop's wave (wave.js)
  const wave = createWave();
  const waveIn = { drop: false, busy: false, full: false, bpm: 0 };
  const ahead = new T.Vector3();
  // where the drop's front stands, for the seam drawn there (layers/flash.js): its progress, its horizon, its distance from it
  const front = { k: null, horizon: 0.5, r: 10 };
  ctx.front = front;
  const sweep = (frame) => {
    waveIn.drop = ctx.dropForced ?? (frame.vj?.part === 'drop' ? 'drop' : frame.section) === 'drop'; // `dropForced`: the checks'
    waveIn.busy = Boolean(frame.vj?.warp?.kind || frame.vj?.journey?.kind);
    waveIn.full = frame.looping === true && !(frame.u.light < 1) && !frame.cues?.pause && !frame.cues?.mute && !ctx.score?.leads; // (no front under the pattern: its own colours step)
    waveIn.bpm = frame.director?.bpm;
    const w = wave.step(frame.dt, waveIn);
    if (w.start) lib.waveStart();
    const turn = frame.patch?.colour ?? null; // a chord's colours, in about a beat; Still keeps the ones on show
    const quick = w.start ? 1 : turn && turn.rate > 0 ? 1 - Math.exp(-frame.dt * turn.rate) : 0;
    lib.setUniforms(ctx.u, quick > (frame.u.colRate ?? 0) ? { ...frame.u, colRate: quick } : frame.u, frame.palette ?? null, w.split ? 'drop' : '', turn ? LOOKS[turn.turn] : null, frame.vj?.part ?? frame.section ?? null);
    views.rest = patternOn(ctx);
    for (let i = 0; i < TARGET_NAMES.length; i++) lib.setLevels(ctx.u.to[TARGET_NAMES[i]], views.levelsFor(TARGET_NAMES[i], frame));
    lib.waveSet(w.k, w.k !== null ? horizonOf(camera, ahead) : 0.5);
    front.k = w.k;
    front.horizon = lib.front?.value.x ?? 0.5;
    front.r = lib.front?.value.y ?? 10;
  };

  // what the next build needs of the processor, made ahead piece by piece, one a frame (a layer's `ahead(seed, kind)` gives its pieces; its `build`
  // takes what is there and makes the rest itself)
  const early = { seed: null, jobs: [], held: false };
  const makeAhead = (seed, kind = null) => {
    if (early.seed === seed) return;
    early.seed = seed;
    early.held = true; // (the frame that prepares the world has enough to do)
    early.jobs = seed === null ? [] : list.flatMap((layer) => layer.ahead?.(seed, kind) ?? []);
  };

  const api = {
    ctx,
    list,
    get seed() { return seeded; },
    /** The kind of the world built (the forced one when the address forces one). */
    get world() { return shown; },
    /** The kind the last build was asked for. */
    get asked() { return asked; },
    /** How many builds there have been. */
    get builds() { return builds; },
    /** The layer names the world on show hides. */
    get hiddenByWorld() { return worlds.off; },
    /** Whether the layer `name` is drawn now (neither the world nor a switch hides it). */
    shows: (name) => !hidden.has(name),
    /** Whether the world on show draws its own effects, and the lenses the post chain drew at once (the budget's
     * VJ rungs: scene-wire.js `drewOf`). */
    get worldEffects() { return worlds.effects; },
    get lensesDrawn() { return ctx.chain?.lenses ?? 0; },

    /** Place everything the seed places, then the world of kind `next` (`world`'s, when the address forces
     * one). */
    build(next, nextKind) {
      // a still's build names no kind (scene-wire.js `frameFor`): the atmosphere takes its pure pick
      const still = nextKind === undefined;
      nextKind ??= 'ground';
      seeded = next;
      asked = nextKind;
      builds++;
      shown = world ?? nextKind;
      // a new world starts with no hero placed: the hero publishes it again in its first update, so
      // no layer reads the place of another world's last frame
      ctx.hero = null;
      worlds.select(shown);
      lib.visit(next); // the heat, the moon and the rest take other colours
      ctx.still = still; // a still takes nothing from the page's memory
      if (still) ctx.score.reset(); // (nor from the song: whatever picks by what it hears has heard nothing yet)
      const forms = worlds.formsOf(next);
      ctx.meets.begin(ctx.world.place, next, forms, ctx.guests.begin(ctx.world.place, next, forms, still), still);
      for (const layer of list) layer.build(next, still);
      worlds.build(next);
      ctx.still = false;
      hide();
      makeAhead(null);
    },

    /** A new scene's colours at once, before its world is built: no ease, and no front over it. */
    recolour(palette, look = null) {
      wave.switched();
      lib.waveSet(null);
      lib.setUniforms(ctx.u, { colRate: 1 }, palette, '', look);
    },

    /** Make the world `kind` of `seed` ahead of its `build` (worlds/index.js `prepare`; `kind` null lets go of it). */
    prepare(kind, seed) {
      if (kind === null || lastFrame === null) {
        worlds.prepare(null);
        centreOf()?.prepareWorld(null);
        cityOf().prepare(null);
        makeAhead(null);
        return;
      }
      Object.assign(worldFrame, lastFrame);
      worldFrame.camera = camera;
      worldFrame.caps = gpu.caps;
      worlds.prepare(kind, seed, worldFrame);
      makeAhead(seed, kind);
      centreOf()?.prepareWorld(kind, seed, landsIn(lastFrame.director, lastFrame.vj));
      cityOf().prepare(isPlace(kind) ? (letIn('city', kind) ? hostOfWorld(kind) : null) : kind, seed); // a drawn place has no city, but where one is let in
    },

    /** Whether the world made ahead for `kind` and `seed` is still compiling (worlds/index.js `waiting`). */
    waiting: (nextSeed, nextKind) => worlds.waiting(nextKind, nextSeed) || centreOf()?.worldWaiting(nextSeed) === true || cityOf().waiting(),

    /** Show a compile what it would skip: `showAll(true)` puts every object of the scene in its sight (the hidden, the ones out
     * of view, the ones on a layer the camera leaves out), `showAll(false)` puts each back as it was. For the moment a compile
     * reads the scene (`gpu.compile`), never over a draw. */
    showAll(on) {
      if (!on) {
        for (const [o, visible, culled, mask] of shownAll) {
          o.visible = visible;
          o.frustumCulled = culled;
          o.layers.mask = mask;
        }
        shownAll = [];
        return;
      }
      scene.traverse((o) => {
        shownAll.push([o, o.visible, o.frustumCulled, o.layers.mask]);
        o.visible = true;
        o.frustumCulled = false;
        if (!o.layers.test(camera.layers)) o.layers.enable(0);
      });
    },

    /** The bisect switches: the names of the layers to leave out. */
    setOff(names) {
      userOff = new Set(names);
      hide();
    },

    /** One frame: the camera and the uniforms from the rig (`frame.cam`, `frame.u`), then each
     * layer. */
    update(frame) {
      // a still has no frame before it: its first update gives each layer what it reads of the others' last one (the centre's
      // place, whose light falls on the land), and the second one is the picture
      if (frame.whole === true && met !== builds) {
        met = builds;
        api.update({ ...frame });
      }
      lastFrame = frame;
      if (!hidden.has('coverland')) frame.cam = ctx.coverLand.aim(frame); // its own flight over the cover's landscape
      const cam = hidden.has('fold') ? frame.cam : ctx.fold.step(frame);
      aimCamera(camera, cam);
      turnedOf(camera, ctx.u.turned.value);
      sweep(frame); // the drop's colours arrive as a front
      if (worlds.kind !== 'ground' || worlds.module.proto) { // a drawn land is updated as a world is
        Object.assign(worldFrame, frame);
        worldFrame.whole = frame.whole === true; // (a live frame does not name it, and the last one's would stay)
        worldFrame.camera = camera;
        worldFrame.caps = gpu.caps;
        worlds.update(views.frameFor('world', worldFrame));
      } else {
        worlds.tick(frame);
      }
      ctx.guests.step(frame.looping === false ? 0 : frame.dt, ctx.score);
      ctx.meets.step(frame.looping === false ? 0 : frame.dt, ctx.score, { bins: frame.live?.bins ?? null, busy: showOn(ctx) !== null });
      // the budget let go of the worlds' effects, or took them back, after the next world was made: made again as it will be built
      const old = worlds.outdated(frame.budget);
      if (old && frame.looping === true) api.prepare(old.kind, old.seed);
      for (const layer of list) {
        if (hidden.has(layer.name)) continue;
        unseen.saw(layer.name);
        const own = { ...frame, cam, camera, caps: gpu.caps };
        if (layer.name === 'post') { // the lenses' cable and the colours'
          own.glass = views.frameFor('glass', own);
          own.tone = views.toneFor(own);
          own.colour = views.colourOf(own);
        }
        layer.update(CABLED[layer.name] ? views.frameFor(CABLED[layer.name], own) : own);
      }
      for (const layer of list) if (!hidden.has(layer.name)) layer.late?.(); // what reads another layer's update of this frame
      if (frame.looping === true && early.jobs.length > 0 && !early.held) early.jobs.shift()();
      early.held = false;
    },

    /** Make the next layer ready that no frame has drawn, because the worlds shown hide it (layers/unseen.js): a promise, or null
     * when none is left. */
    unseen() {
      if (!lastFrame) return null;
      const own = { ...lastFrame, dt: 0, camera, caps: gpu.caps };
      return unseen.next((name) => worlds.off.includes(name) && !userOff.has(name), (layer) => {
        layer.update(CABLED[layer.name] ? views.frameFor(CABLED[layer.name], own) : own);
        if (hidden.has(layer.name)) layer.hide?.();
      });
    },

    /** The kinds of world, among the drawn places `places` too, that a change should not go to yet: they show too much that is not made. */
    leaveOut(places) {
      return unseen.leaveOut([...WORLD_KINDS, ...places], shown, (kind) => moduleOf(kind).off ?? [], userOff);
    },

    /** The targets of the patch bay the scene just built shows. */
    get targets() {
      return shownIn(hostOfWorld(shown), {
        off: [...hidden], wet: ctx.river?.none !== true, city: ctx.city === true, blobs: ctx.liquid?.shown === true,
        weather: WEATHERS.includes(ctx.atmo?.name), drawn: isPlace(shown),
      });
    },

    /** The canvas has a new size: the layers that read it (the post chain's size uniforms and its
     * history) take it before the next draw. */
    refit() {
      for (const layer of list) if (!hidden.has(layer.name)) layer.refit?.();
    },

    /** Draw the scene to the canvas (the post layer's chain, when it has one). */
    draw() {
      if (ctx.render) ctx.render();
      else gpu.render(scene, camera);
    },

    /** Render the scene as it stands into a small target and read its statistics. */
    async readStats(target) {
      const was = camera.aspect;
      camera.aspect = target.width / target.height;
      camera.updateProjectionMatrix();
      const pixels = await gpu.read(scene, camera, target);
      camera.aspect = was;
      camera.updateProjectionMatrix();
      return frameStats(pixels, target.width, target.height);
    },

    dispose() {
      worlds.dispose();
      for (const layer of list) layer.dispose();
    },
  };
  api.build(seed, kind);
  // the switches the page was opened with hide their layers from the first frame
  api.setOff(off);
  return api;
}
