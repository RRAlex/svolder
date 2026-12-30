/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The layer of the ground that folds up through a build and snaps flat on the drop (fold-plan.js the choice, the clock, the
// bend and the camera; tsl/fold.js the shaders). It draws nothing of its own. In a visit that folds, everything on the land
// wears a bent copy of its material: the land's rings, the water, the trees, the beacons, the marks and what stands on the
// ground of the objects. The copies are compiled beside the frame once the scene has settled and put on while the land is
// flat, where they draw what the layers' own draw, so nothing is made or swapped when a build begins; the scene's end takes
// them off. The city of such a visit is made bent at once (layers/city.js: denser, on a street plan). The centre piece and
// its swarm stand as one piece and are moved whole. A visit without a fold holds and pays nothing of this.
//
// What stands on the land says so once, in `ctx.riders` (layers/flora.js) or `ctx.standing`: `{ mesh, at }`, `at()` the flat
// place (a vec3 node) the instance stands on, for what must keep its shape, or without `at` where every point bends by its own
// place; `water` marks the river's surface; `{ group }` what the CPU moves whole, at the centre piece's place.
//
//   foldLayer(ctx)              the factory; `probe()` and `racks()` (what wears a copy) for the checks, `hold(share)` a still's fold at that share (null: the
//                               address's)
//   ctx.fold.takes(seed, kind)  whether a visit folds, before it is built
//   ctx.fold.visit              whether the visit on show does
//   ctx.fold.nodes()            the shaders' side, made at the first asking
//   ctx.fold.step(frame)        the frame's first step: the clock; returns the camera with the fold's move on it
//   ctx.fold.on, .lifted        whether the land is bent now, and further than a mirror in the water could still follow
//   ctx.fold.rests              whether lenses and glitches keep off the picture
//   ctx.fold.keep               whether the scene stays for a fold
//   ctx.fold.shade              how far the standing land shuts the sun out, 0 to 1

import { createFoldNodes } from '../tsl/fold.js';
import { BACK_LAYER } from '../backdrop.js';
import { pickCity } from './city-plan.js';
import {
  MIRROR_TURN, aimFold, createFold, foldDraw, foldInput, foldMatrix, foldWord, heldFold, landFolds, skyShut,
} from './fold-plan.js';
import { createTerrain } from './land.js';
import { pickLiquid } from './liquid-kinds.js';
import { ease } from '../num.js';

/** The draws of a scene before its copies are compiled, and the seconds the streets take to light. */
const SETTLE_DRAWS = 60;
const LIGHT_S = 5;
/** The land's step of the budget under which nothing folds: its far ring is too coarse to stand as a wall. */
const LEAST_RINGS = 0.6;

export const foldLayer = (ctx) => {
  const { T } = ctx;
  const word = foldWord(globalThis.location?.search);
  const asked = word !== null && word !== 'off';
  const share = asked && word !== 'on' ? Number(word) : null;
  // (a pointer that is coarse is a phone's: nothing folds there)
  const coarse = Boolean(globalThis.matchMedia?.('(pointer: coarse)')?.matches);
  const tier = ctx.gpu?.tier === 'webgpu' ? 'webgpu' : 'webgl2';
  const clock = createFold();
  const input = {};
  const cam = {};
  const numbers = { turn: 0, waveR: 0, waveH: 0 };
  const eye = { x: 0, y: 0, z: 0 };
  const matrix = new Array(16);
  const sun = { x: 0, y: 1, z: 0 };
  const fits = { seed: null, ok: false };
  let nodes = null;
  let racks = null; // what stands on the land: `{ mesh, at, water, copies: Map(own -> copy), own, worn, hid }`
  let land = null; // the rings' set `{ set, ready }`
  let visit = false;
  let still = true;
  let draws = 0;
  let worn = false;
  let paid = true;
  let lit = 0;
  let state = clock.state;
  let forced = null;
  let shade = 0;
  let compiles = 0;

  const makeNodes = () => { nodes ??= createFoldNodes(ctx); return nodes; };

  /** Whether the land of `seed` is low enough (asked again as the visit made ahead is built: the last answer stands). */
  const low = (seed) => {
    if (fits.seed !== seed) {
      fits.seed = seed;
      fits.ok = landFolds(createTerrain(seed));
    }
    return fits.ok;
  };
  const takes = (seed, kind) => kind === 'ground' && !coarse && word !== 'off' && (asked || foldDraw(seed))
    && !pickLiquid(seed, kind, true, tier).shown && (asked || pickCity(seed, kind).on) && low(seed);

  // (a folding city costs no more than the city it stands for: only the land's own step ends it)
  const pays = (budget) => asked || !budget || (budget.rings ?? 1) >= LEAST_RINGS;

  /** Compile the meshes of `twins` beside the frame; a still draws them as they are. */
  function compile(twins, entry) {
    if (still || !ctx.gpu?.compile) {
      entry.ready = true;
      return;
    }
    const scene = new T.Scene();
    for (const twin of twins) {
      twin.frustumCulled = false;
      scene.add(twin);
    }
    compiles += twins.length;
    // a compile that failed leaves the entry unready: nothing folds then
    entry.settled = Promise.resolve(ctx.gpu.compile(scene, ctx.camera)).then(() => { entry.ready = true; }, () => {});
  }

  /** The bent copy of the material `own` a rack's mesh wears. */
  function copyOf(rack, own) {
    const had = rack.copies.get(own);
    if (had) return had;
    const copy = { material: rack.water ? nodes.water(own) : nodes.wear(own, rack.at), ready: false, settled: null };
    rack.copies.set(own, copy);
    const twin = rack.mesh.clone();
    twin.material = copy.material;
    // (the renderer files a mesh drawn many times by its own id: compiled under another, its shaders would be built again)
    if (twin.count !== undefined) twin.count = 2;
    twin.uuid = rack.mesh.uuid;
    twin.visible = true;
    twin.layers.mask = rack.mesh.layers.mask;
    compile([twin], copy);
    return copy;
  }

  const draw = (mesh) => mesh.visible && (mesh.count === undefined || mesh.count > 0);

  function make() {
    makeNodes();
    racks ??= [...(ctx.riders ?? []), ...(ctx.standing ?? []).filter((s) => s.mesh)].map(({ mesh, at = null, water = false }) => ({
      mesh, at, water, copies: new Map(), own: null, worn: null, hid: false,
    }));
    const seen = [];
    const set = ctx.land.warmMelt(nodes.ground(seen));
    set.rings.forEach((r, i) => nodes.dress(r.material, () => seen[i]));
    land = { set, ready: false, settled: null };
    const twins = ctx.land.placeBars(set);
    for (const twin of twins) twin.layers.set(BACK_LAYER);
    compile(twins, land);
    for (const rack of racks) if (draw(rack.mesh)) copyOf(rack, rack.mesh.material);
  }

  const ready = () => land?.ready === true && racks.every((r) => !draw(r.mesh) || r.mesh.material === r.worn?.material
    || r.copies.get(r.mesh.material)?.ready === true);

  /** Put on what is ready where a layer shows its own material: at first, and whenever a layer changed it. */
  function dressAll() {
    ctx.land.adoptMelt(land.set);
    for (const rack of racks) {
      const { mesh } = rack;
      if (rack.hid) {
        mesh.visible = true;
        rack.hid = false;
      }
      if (!draw(mesh) || mesh.material === rack.worn?.material) continue;
      const own = mesh.material;
      const copy = copyOf(rack, own);
      if (copy.ready) {
        rack.own = own;
        rack.worn = copy;
        mesh.material = copy.material;
      } else if (state.on) {
        // what a bent land carries is not drawn flat across it: it comes when its copy is there
        mesh.visible = false;
        rack.hid = true;
      }
    }
    worn = ctx.land.melting === true;
  }

  /** Take the copies off and let them go, each once the compile that reads it is over. */
  function release() {
    if (!land) return;
    const free = (entry, drop) => (entry.settled ? entry.settled.then(drop) : drop());
    if (worn) ctx.land.dropMelt();
    const { set } = land;
    free(land, () => { for (const r of set.rings) r.material.dispose(); });
    land = null;
    for (const rack of racks) {
      if (rack.hid) rack.mesh.visible = true;
      if (rack.worn && rack.mesh.material === rack.worn.material) rack.mesh.material = rack.own;
      for (const copy of rack.copies.values()) free(copy, () => copy.material.dispose());
      rack.copies.clear();
      rack.own = null;
      rack.worn = null;
      rack.hid = false;
    }
    worn = false;
  }

  const ok = () => visit && worn && paid && ctx.city === true && ctx.land.melting === true && !ctx.barsWaiting;

  /** Move the centre piece and its swarm with the ground under them. */
  function carry() {
    const at = state.on ? ctx.hero?.pos : null;
    if (at) foldMatrix(eye, numbers, at[0], at[2], matrix);
    for (const { group } of ctx.standing ?? []) {
      if (!group) continue;
      if (at) {
        group.matrixAutoUpdate = false;
        group.matrix.fromArray(matrix);
        group.matrixWorldNeedsUpdate = true;
      } else if (!group.matrixAutoUpdate) {
        group.matrixAutoUpdate = true;
        group.updateMatrix();
        group.matrixWorldNeedsUpdate = true;
      }
    }
  }

  function write(frame) {
    const at = ctx.camera.position;
    eye.x = at.x;
    eye.y = at.y;
    eye.z = at.z;
    numbers.turn = state.turn;
    numbers.waveR = state.waveR;
    numbers.waveH = state.waveH;
    lit = still || forced !== null || share !== null ? 1 : Math.min(1, lit + (frame.dt ?? 0) / LIGHT_S);
    nodes.uni.eye.value.set(at.x, at.y, at.z, state.turn);
    nodes.uni.run.value.set(state.waveR, state.waveH, state.hush, state.flash);
    nodes.uni.town.value = ease(lit);
    const dir = ctx.env?.sunDir?.value;
    if (dir) {
      sun.x = dir.x;
      sun.y = dir.y;
      sun.z = dir.z;
    }
    shade = state.on ? skyShut(sun, eye, state.turn) : 0;
  }

  const probe = () => ({
    state, visit, worn, ready: land !== null && ready(), shade, compiles,
    racks: (racks ?? []).filter((r) => r.worn).length,
    copies: (racks ?? []).reduce((n, r) => n + r.copies.size, 0),
    pending: (racks ?? []).filter((r) => [...r.copies.values()].some((c) => !c.ready)).length,
    nodes,
  });
  const api = {
    takes,
    probe,
    nodes: makeNodes,
    get asked() { return asked; },
    get visit() { return visit; },
    get on() { return state.on; },
    get lifted() { return state.turn > MIRROR_TURN; },
    get rests() { return state.phase === 'rise' || (state.phase === 'snap' && state.age < 0.35); },
    get keep() { return state.owns; },
    get shade() { return shade; },
    /** Hold a fold at that share of its angle (null: the music's again). */
    hold(k) { forced = k; },
    step(frame) {
      if (!visit) return frame.cam;
      const k = forced ?? share;
      if (k !== null || !frame.looping) {
        // a still, or a held fold: a function of the share alone
        const there = (still || worn) && ctx.city === true;
        state = heldFold(there ? k ?? 0 : 0, frame.vj?.level ?? 1);
      } else {
        foldInput(frame, input);
        input.ok = ok();
        state = clock.step(input);
      }
      return aimFold(frame.cam, state, cam);
    },
  };
  ctx.fold = api;

  return {
    name: 'fold',
    group: null,
    object: null,
    build(seed, isStill = false) {
      release();
      clock.cut();
      state = clock.state;
      still = isStill;
      visit = !ctx.world?.place && takes(seed, ctx.world?.kind ?? 'ground');
      draws = 0;
      lit = 0;
      shade = 0;
    },
    update(frame) {
      if (!visit || !ctx.land?.warmMelt) return;
      paid = pays(frame.budget);
      if (ctx.city !== true || ctx.land.bars || (!paid && !state.on)) {
        release();
        return;
      }
      draws++;
      // (the first picture of the page does not wait behind this)
      if (!land && (still || (ctx.drawn !== false && draws > SETTLE_DRAWS))) make();
      if (nodes) write(frame);
    },
    /** After every layer's update: what one of them changed is dressed again, and the CPU's pieces follow the ground. */
    late() {
      if (nodes) nodes.uni.traced.value = ctx.atmo?.name === 'blacklight' || ctx.lensTraces ? 1 : 0;
      if (land && (worn || ready())) dressAll();
      carry();
    },
    probe,
    racks: () => racks ?? [],
    hold: api.hold,
    dispose() {
      release();
      delete ctx.fold;
    },
  };
};
