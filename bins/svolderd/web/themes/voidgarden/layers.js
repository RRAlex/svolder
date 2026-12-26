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
//                                          (`centre`: the kind the address's `centre:<name>` holds) // 0.44.0 3.1 hook
//   needsBuild(view, seed, kind)       whether layers whose `seed` and `asked` are `view`'s must be built again
//                                      for `seed` and `kind` (the scene's check each step: a forced `world:<kind>`
//                                      shows that kind whatever is asked, so the kind asked is what it compares)
//   ORDER                             the layer names, in the order they are built and drawn
//   BACKDROP                          the layers drawn at the budget's share of the resolution
//   frameStats(pixels, w, h)          the statistics of a small readback

import { createLib } from './tsl/lib.js';
import { createSprites } from './tsl/sprite.js';
import { createWorldRuntime } from './worlds/index.js';
import { coverLensLayer } from './layers/cover-lens.js'; // 0.44.0 1.5 hook
import { atmosphereLayer } from './layers/atmosphere.js'; // 0.44.0 2.1 hook
import { beaconsLayer } from './layers/beacons.js';
import { floraLayer } from './layers/flora.js';
import { centreLayer, landsIn } from './layers/centre-host.js'; // 0.44.0 3.1 hook (the centre piece: kind `sphere` is today's hero)
import { journeyCoverLayer } from './layers/journey-cover.js'; // 0.43.0 L2.3 hook
import { caveMouthLayer } from './worlds/cave-mouth.js'; // 0.44.0 4.3 hook
import { landLayer } from './layers/land.js';
import { marksLayer } from './layers/marks.js';
import { objectsLayer } from './layers/objects.js'; // 0.41.0 3.4 hook
import { particlesLayer } from './layers/particles.js';
import { postLayer } from './layers/post.js';
import { riverLayer } from './layers/river.js';
import { skyLayer } from './layers/sky.js';
import { flashLayer } from './layers/flash.js'; // 0.44.0 5.1 hook
import { shaftsLayer } from './layers/shafts.js'; // 0.46.0 2.5 hook
import { blurLayer } from './layers/whipblur.js'; // 0.44.0 5.6 hook
import { veilLayer } from './layers/veil.js'; // 0.44.0 5.1 hook
import { BACK_LAYER } from './tsl/post.js';
import { FOV_MAX } from './motion.js'; // 0.43.0 L2.11 hook

/** The night the scene is drawn on (the page's own ground, #030406). */
const GROUND = '#030406';

/** The factories, in drawing order: the post layer is last. */
const FACTORIES = [
  ['sky', skyLayer], ['land', landLayer], ['river', riverLayer], ['flora', floraLayer],
  ['cavemouth', caveMouthLayer], // 0.44.0 4.3 hook (the hillside the approach journey flies into)
  ['beacons', beaconsLayer], ['hero', centreLayer], ['particles', particlesLayer], // 0.44.0 3.1 hook
  ['marks', marksLayer], ['objects', objectsLayer], // 0.41.0 3.4 hook
  ['cover', journeyCoverLayer], // 0.43.0 L2.3 hook
  ['whipblur', blurLayer], // 0.44.0 5.6 hook (the camera moves' blur pass)
  ['coverlens', coverLensLayer], // 0.44.0 1.5 hook
  ['atmosphere', atmosphereLayer], // 0.44.0 2.1 hook
  ['shafts', shaftsLayer], // 0.46.0 2.5 hook (the air: writes the post composite's depth haze and draws the light shafts' pass)
  ['flash', flashLayer], // 0.44.0 5.1 hook (the flash patterns' pass)
  ['veil', veilLayer], // 0.44.0 5.1 hook (a pass over the post chain's picture, as the cover lens)
  ['post', postLayer],
];

/** The layer names, in order. */
export const ORDER = FACTORIES.map(([name]) => name);

/** The backdrop: the layers drawn at the budget's share of the resolution (the post chain's back
 * pass); the hero, the beacons and the particles are drawn at the canvas's own. */
export const BACKDROP = Object.freeze(['sky', 'land', 'river', 'flora', 'cavemouth']); // 0.44.0 4.3 hook

/** Whether layers (`view`: their `seed` and the kind `asked` of their last build) must be built again. */
export const needsBuild = (view, seed, kind) => seed !== view.seed || kind !== (view.asked ?? view.world);

/** Move `camera` to the rig's `cam` (a frame's final camera: a journey or the timewarp may have widened the rig's
 * lens): the lens never opens past `FOV_MAX`, which the lens and hole maths read. */
export function aimCamera(camera, cam) {
  camera.position.set(cam.x, cam.y, cam.z);
  camera.up.set(0, 1, 0);
  camera.lookAt(cam.lookX, cam.lookY, cam.lookZ);
  camera.rotateZ(cam.roll);
  const fov = Math.min(cam.fov, FOV_MAX); // 0.43.0 L2.11 hook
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
  off = new Set(), seed = 0, kind = 'ground', world = null, centre = null, // 0.44.0 3.1 hook (centre: the debug word's kind)
  wfx = true, // 0.44.0 F2 hook (the budget's `wfx` at the first build)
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
    centreWord: centre, // 0.44.0 3.1 hook
    budgetWfx: wfx, // 0.44.0 F2 hook
  };
  const worlds = createWorldRuntime(ctx);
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
  // order their first updates came in // 0.44.0 5.1 hook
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
  // what the world on show is handed each frame (rewritten in place)
  const worldFrame = {};
  // the last frame the layers were handed (the world made ahead updates once with it: `prepare`)
  let lastFrame = null; // 0.44.0 1.4 hook
  const centreOf = () => list.find((layer) => layer.name === 'hero')?.centre; // 0.44.0 3.1 hook
  /** The layers hidden: the bisect switches' and the world's. */
  const hide = () => {
    hidden = new Set(userOff);
    for (const name of worlds.off) hidden.add(name);
    for (const layer of list) if (layer.object) layer.object.visible = !hidden.has(layer.name);
    for (const layer of list) if (hidden.has(layer.name)) layer.hide?.(); // 0.43.0 3.11 hook (a layer lets go of what it published)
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
    /** Whether the world on show draws its own effects, and the lenses the post chain drew at once (the budget's
     * VJ rungs: scene-wire.js `drewOf`). */
    get worldEffects() { return worlds.effects; },
    get lensesDrawn() { return ctx.chain?.lenses ?? 0; },

    /** Place everything the seed places, then the world of kind `next` (`world`'s, when the address forces
     * one). */
    build(next, nextKind) {
      // a still's build names no kind (scene-wire.js `frameFor`): the atmosphere takes its pure pick
      const still = nextKind === undefined; // 0.44.0 2.1 hook
      nextKind ??= 'ground';
      seeded = next;
      asked = nextKind;
      builds++;
      shown = world ?? nextKind;
      // a new world starts with no hero placed: the hero publishes it again in its first update, so
      // no layer reads the place of another world's last frame
      ctx.hero = null;
      worlds.select(shown);
      for (const layer of list) layer.build(next, still); // 0.44.0 2.1 hook
      worlds.build(next);
      hide();
    },

    /** Make the world `kind` of `seed` ahead of its `build` (worlds/index.js `prepare`; `kind` null lets go of it). */
    prepare(kind, seed) { // 0.44.0 1.4 hook
      if (kind === null || lastFrame === null) {
        worlds.prepare(null);
        centreOf()?.prepareWorld(null); // 0.44.0 3.1 hook
        return;
      }
      Object.assign(worldFrame, lastFrame);
      worldFrame.camera = camera;
      worldFrame.caps = gpu.caps;
      worlds.prepare(kind, seed, worldFrame);
      centreOf()?.prepareWorld(kind, seed, landsIn(lastFrame.director, lastFrame.vj)); // 0.44.0 3.1 hook
    },

    /** Whether the world made ahead for `kind` and `seed` is still compiling (worlds/index.js `waiting`). */
    waiting: (nextSeed, nextKind) => worlds.waiting(nextKind, nextSeed) || centreOf()?.worldWaiting(nextSeed) === true, // 0.44.0 1.4 hook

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
      lastFrame = frame; // 0.44.0 1.4 hook
      aimCamera(camera, frame.cam);
      lib.setUniforms(ctx.u, frame.u, frame.palette ?? null, frame.vj?.part === 'drop' ? 'drop' : frame.section); // 0.46.0 2.2 hook
      if (worlds.kind !== 'ground') {
        Object.assign(worldFrame, frame);
        worldFrame.camera = camera;
        worldFrame.caps = gpu.caps;
        worlds.update(worldFrame);
      } else {
        worlds.tick();
      }
      // the budget let go of the worlds' effects, or took them back, after the next world was made: made again as it will be built
      const old = worlds.outdated(frame.budget);
      if (old && frame.looping === true) api.prepare(old.kind, old.seed);
      for (const layer of list) {
        if (!hidden.has(layer.name)) layer.update({ ...frame, camera, caps: gpu.caps });
      }
      for (const layer of list) if (!hidden.has(layer.name)) layer.late?.(); // 0.46.0 4.3 hook (what reads another layer's update of this frame)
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
