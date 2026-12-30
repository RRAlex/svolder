/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The layer of the liquid ground (melt-plan.js the clock and the height, tsl/melt.js the shaders). It draws nothing of its
// own: while a melt runs, the land's rings and the flora wear variants of their materials (the flora rides the waves by
// the height under its foot), and at the melt's end their own come back. What is placed on the CPU (the beacons, the
// objects on the ground, a standing centre piece) reads `ctx.melt.lift`, so it rides too; the water and its edge stay.
// The variants are made and compiled ahead, when the next drop is one that melts, so a visit that never melts builds
// nothing and the swap is free; a melt waits some bars for them.
//
//   meltLayer(ctx)              the factory; `probe()` -> `{ state, ready, on, riders }` for the checks
//   ctx.melt.lift(x, z, h)      the height now of what stands at (x, z) on ground of height `h` (`h` while solid);
//   ctx.melt.lifting            whether the ground is molten
//   ctx.melt.coming             whether a drop's melt is owed and only waits for its bar line (the liquid blobs go under
//                               for it; it begins once they are gone: `ctx.liquid.age`)

import { createMeltNodes } from '../tsl/melt.js';
import {
  createMelt, heldMelt, meltGround, meltHeight, meltInput, meltRoll, meltUniforms, meltWord,
} from './melt-plan.js';
import { near } from '../num.js';
import { ridersOf, twinsOf } from './riders.js';

/** The draws the page has made before the variants may be compiled: the first load's own compile is done by then. */
const SETTLE_DRAWS = 90;
const NONE = Object.freeze([]);

export const meltLayer = (ctx) => {
  const { T } = ctx;
  const word = meltWord(globalThis.location?.search);
  const held = word !== null && !Number.isNaN(Number(word)) ? Number(word) : null;
  const melt = createMelt(held === null ? word : null);
  const input = {};
  const numbers = {};
  const centre = { x: 0, z: 0 };
  let nodes = null;
  let made = null; // `{ set, riders: [{ mesh, own, variant }], ready, settled (its compile) }`
  let draws = 0;
  let on = false;
  let starts = 0;
  let lastZ = null;
  let speed = 0;
  let coming = false;
  let forced = null; // the share of the melt a check or a clip holds (`probe().hold`), and the centre it took
  let centred = false;

  /** Make the variants, and compile them when `compile` (a live page); a still draws them as they are. */
  function make(compile) {
    nodes ??= createMeltNodes(ctx);
    const set = ctx.land.warmMelt(nodes);
    const riders = ridersOf(ctx, nodes.ride);
    const entry = { set, riders, ready: false };
    made = entry;
    if (!compile || !ctx.gpu?.compile) {
      entry.ready = true;
      return;
    }
    const scene = new T.Scene();
    twinsOf(scene, riders, ctx.land.placeBars(set));
    // a compile that failed leaves it unready: the swap would build the variants on the spot
    entry.settled = Promise.resolve(ctx.gpu.compile(scene, ctx.camera)).then(() => { entry.ready = true; }, () => {});
  }

  /** Let the variants go, once a compile that reads them is over. */
  function free() {
    const gone = made;
    made = null;
    if (!gone) return;
    const drop = () => {
      for (const r of gone.riders) r.variant.dispose();
      for (const r of gone.set.rings) r.material.dispose();
    };
    if (gone.settled) gone.settled.then(drop);
    else drop();
  }

  /** Swap the ground and what rides it, or bring them back; asked every frame. A mesh with nothing planted keeps its own
   * material: the renderer files an empty draw apart from a full one, and would build the other's shaders for it on the spot. */
  function show(want) {
    if (!want && !on) return;
    if (want && !on && (!made?.ready || !ctx.land.adoptMelt(made.set))) return;
    if (!want) ctx.land.dropMelt();
    const riders = made?.riders ?? NONE;
    for (let i = 0; i < riders.length; i++) {
      const { mesh, own, variant } = riders[i];
      const worn = want && mesh.count !== 0 ? variant : own;
      if (mesh.material !== worn) mesh.material = worn;
    }
    on = want;
  }

  /** The centre, fixed in the world as a melt begins: ahead of where the camera will be. */
  function place(state, cam) {
    const z = cam.z - state.look.ahead - (state.big ? 0 : Math.min(60, speed * 5));
    const terrain = ctx.terrain;
    centre.x = (terrain.flightX ?? terrain.riverX)(z) + state.look.side;
    centre.z = z;
  }

  function apply(state) {
    nodes.write(meltUniforms(state, centre.x, centre.z, numbers), state.look);
  }

  // (read by the checks and clips through the driver's `layerCtx().melt`)
  const probe = () => ({
    state: melt.state, ready: made?.ready === true, on, riders: made?.riders.length ?? 0,
    materials: made ? [...made.set.rings.map((r) => r.material), ...made.riders.map((r) => r.variant)] : [],
    originals: made ? [...new Set(made.riders.map((r) => r.own))] : [],
  });
  ctx.melt = {
    probe,
    get lifting() { return on || ctx.coverLand?.up === true; }, // the ground goes under the cover's landscape
    get coming() { return coming; },
    lift: (x, z, h) => (on ? meltHeight(numbers, x, z, h) : ctx.coverLand?.lift(x, z, h) ?? h),
    /** Hold a still's melt at share `p` (null: as the address says), the centre taken at its first frame. */
    hold(p) {
      forced = p;
      centred = false;
    },
    /** Move a held melt on, its centre staying. */
    share(p) { forced = p; },
  };

  return {
    name: 'melt',
    group: 'base',
    object: null,
    build() {
      show(false);
      // (the variants stay while the new world's hooks are theirs; the drops' count and a melt owed outlive the scene)
      melt.cut();
      coming = false;
      lastZ = null;
    },
    update(frame) {
      const { cam, budget } = frame;
      const dt = frame.dt ?? 0;
      if (lastZ !== null && dt > 0) speed += (Math.abs(cam.z - lastZ) / dt - speed) * near(dt, 6.32);
      lastZ = cam.z;
      const ground = meltGround(ctx);
      const pays = budget?.vjfx !== false || word !== null;
      // a still: the held word's melt, a function of the seed and the word
      if (!frame.looping) {
        coming = false;
        if ((word === null && forced === null) || !ground) {
          show(false);
          return;
        }
        const state = heldMelt(frame.seed ?? 0, forced ?? held ?? 0.45);
        if (!made) make(false);
        if (forced === null || !centred) place(state, cam);
        centred = forced !== null;
        apply(state);
        show(true);
        return;
      }
      draws++;
      if (made && !on && !ctx.land.meltFits(made.set)) free();
      meltInput(frame, word, input);
      if (held !== null) {
        if (!made && ground) make(true);
        if (made?.ready && ground) {
          const state = heldMelt(input.seed, held);
          if (!on) place(state, cam);
          apply(state);
          show(true);
        } else show(false);
        return;
      }
      input.ok = ground && !ctx.land.bars;
      input.ready = made?.ready === true;
      input.pays = pays;
      input.busy ||= ctx.barsWaiting === true; // the land-as-bars centre waits for the ground to set
      input.busy ||= ctx.coverLights?.up === true;
      input.busy ||= !melt.state.on && ctx.liquid?.age >= 0; // no melt begins under a cluster of the liquid blobs
      if (!made && ground && pays && draws > (word === null ? SETTLE_DRAWS : 2) && frame.director && !frame.cues?.pause
        && (word !== null || melt.state.waiting || meltRoll(input.seed, melt.state.n, melt.state.was))) make(true);
      const state = melt.step(input);
      coming = state.waiting && input.ok && input.ready && pays;
      if (state.on) {
        if (state.starts !== starts) {
          starts = state.starts;
          place(state, cam);
        }
        apply(state);
      }
      show(state.on);
    },
    /** The blacklight air and the outline lens trace every patch's edge: the liquid draws calmer under them (read after
     * their layers' updates). */
    late() {
      if (on) nodes.uni.soft.value = ctx.neonLens === true || ctx.atmo?.name === 'blacklight' ? 1 : 0;
    },
    probe,
    dispose() {
      show(false);
      free();
    },
  };
};
