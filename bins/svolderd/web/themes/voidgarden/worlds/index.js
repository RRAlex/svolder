/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The worlds of Void Garden: the ground and seven others (sky, space, underwater, tunnel, grid, mirror, data),
// each a module (worlds/<kind>.js) the scene shows one at a time. A track's set is six worlds, each a seed; the
// kind of each is a pure function of the set and the index. Pure: no DOM, no clock, seeded hashes only (the
// runtime touches the layers' context it is handed, nothing else).
//
//   WORLD_KINDS, WORLD_SET     the kinds in order; the worlds in a set (the director walks them)
//   JOURNEY_KINDS              the continuous moves between two worlds, in order
//   MODULES, moduleOf(kind)    the modules by kind, one shared instance each, for what is fixed about a world
//                              (`name`, `off`, `journey`); an unknown kind is the ground
//   createModules()            -> a fresh module of each kind: the runtime of a mount owns these, so no state is
//                              shared between two mounts
//   worldOf(seed, index, salt) -> { kind, seed }: world `index` (mod `WORLD_SET`) of the set a track `seed` (and a
//                              new set's `salt`, 0 for the first) makes; the first world of a set is the ground,
//                              the rest about 3 in 5 ground (about 2 in 3 over a set)
//   kindWeights(part, energy)  -> `{ [kind]: weight }`: how much the music leans to each kind; the ground is 1,
//                              calm favours the sky and the sea, a dense drop the tunnel and space
//   journeyBetween(from, to, wet = true)  -> `{ kind, reverse }` when one world has a journey into the other (a
//                              module's `journey: { from, kind }`; `reverse` runs it the other way round), else null;
//                              `wet` false (no water under the ground's line) refuses a dive (0.43.0 2.2a hook)
//   IDENTITY                   the hooks' resting value: `(node) => node`
//   createWorldRuntime(ctx, modules = createModules())
//                              -> `{ select(kind), build(seed), update(frame), kind, module, off, dispose() }`
//
// A world module is `{ name, off, flight(terrain), build(ctx, seed), update(ctx, frame), journey, dispose(ctx) }`,
// made by a factory (`createSky()`...) once for each mount, so what a world keeps lives in its factory's closure:
//   off       the layer names hidden (and not updated) while the world shows
//   flight    `(terrain) => { flightX(z), flightY(z) } | null`: the camera's flight line (null: the river's line at
//             its usual height); `flightX` replaces `riverX`, `flightY` lifts the flight's target height; an optional
//             `floorAt(x, z)` is a floor of its own (the sky's sea level) the journey camera stays over, null = the land
//   build     after the layers are built for `seed`: makes the world's own objects and may set the hooks
//             `ctx.world.vertex(node)` and `ctx.world.colour(node)` (the land's: the ring's world position and
//             colour nodes) and `ctx.world.post(node)` (the post chain's: `node` the finished picture as a
//             texture node a pass of its own samples, the node to draw returned). Each is the identity until set;
//             the runtime puts them back before the next world and tells the land and the chain to take them
//             (`ctx.land.applyWorld()`, `ctx.chain.applyWorld()`). A hook is one function the module makes once
//             (in its factory), the same each build: a function that changes wires the material again
//   update    each frame, before the layers; `frame.wfx` says whether the worlds' own effects (the passes of the
//             world: its haze, its rays) may run: the budget's `wfx` read once at the world's first frame after
//             `build` and kept for the visit, so a rung given up applies at the next world, never mid-world. It
//             gates the world's extras only: its body (the land, the geometry, the flight line, the layers it
//             hides) never depends on it, so every world is reachable on a phone
//   journey   `{ from, kind }`: the world a continuous move leads into this one from (the ground's has none)
//   dispose   frees what build made
// `ctx.world` is `{ kind, off, vertex, colour, post }`: the kind on show, the layer names it hides and the hooks.

import { hashStr } from '../rng.js';
import { createData } from './data.js';
import { createGrid } from './grid.js';
import { createMirror } from './mirror.js';
import { createSky } from './sky.js';
import { createSpace } from './space.js';
import { createTunnel } from './tunnel.js';
import { createUnderwater } from './underwater.js';

export const WORLD_KINDS = Object.freeze(['ground', 'sky', 'space', 'underwater', 'tunnel', 'grid', 'mirror', 'data']);
export const JOURNEY_KINDS = Object.freeze([
  'climb', 'climb-further', 'dive', 'approach', 'dissolve', 'flip', 'glyph-rise',
]);

/** The worlds in a track's set. */
export const WORLD_SET = 6;

/** The chance that a world after a set's first is the ground. */
const GROUND_SHARE = 0.6;

const ABSTRACT = WORLD_KINDS.filter((k) => k !== 'ground');

/** The ground: no layer hidden, the land's flight line (the form's: 0.43.0 2.2a hook), no hooks. */
const createGround = () => Object.freeze({
  name: 'ground',
  off: Object.freeze([]),
  flight: (terrain) => terrain?.ground ?? null, // 0.43.0 2.2a hook (the land's own flight line)
  build() {},
  update() {},
  dispose() {},
});

/** A module of each kind, new. */
export const createModules = () => ({
  ground: createGround(),
  sky: createSky(),
  space: createSpace(),
  underwater: createUnderwater(),
  tunnel: createTunnel(),
  grid: createGrid(),
  mirror: createMirror(),
  data: createData(),
});

/** The modules of the page's kinds, shared: what is fixed about a world (`name`, `off`, `journey`). The runtime of a
 * mount builds from `createModules()`, never from these. */
export const MODULES = Object.freeze(createModules());
const ground = MODULES.ground;

export const moduleOf = (kind) => (Object.hasOwn(MODULES, kind) ? MODULES[kind] : ground);

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);

export function worldOf(seed, index, salt = 0) {
  const k = ((index % WORLD_SET) + WORLD_SET) % WORLD_SET;
  const own = salt === 0 && k === 0 ? seed : (hashStr(`${seed}\u0000${salt}\u0000${k}`) % 10000) / 100;
  if (k === 0) return { kind: 'ground', seed: own };
  const u = (hashStr(`kind:${seed}\u0000${salt}\u0000${k}`) % 100000) / 100000;
  if (u < GROUND_SHARE) return { kind: 'ground', seed: own };
  const at = Math.floor(((u - GROUND_SHARE) / (1 - GROUND_SHARE)) * ABSTRACT.length);
  return { kind: ABSTRACT[Math.min(at, ABSTRACT.length - 1)], seed: own };
}

export function kindWeights(part, energy) {
  const e = clamp(energy);
  const calm = clamp(1 - 1.4 * e) * (part === 'drop' ? 0.8 : 1);
  const dense = e * (part === 'drop' ? 1 : part === 'build' ? 0.6 : 0.25);
  return {
    ground: 1,
    sky: 0.9 + 1.6 * calm,
    space: 0.9 + 1.7 * dense,
    underwater: 0.85 + 1.6 * calm,
    tunnel: 0.9 + 1.7 * dense,
    grid: 1.5 + 0.5 * dense + 0.3 * calm,
    mirror: 1.5 + 0.4 * dense,
    data: 1.5 + 0.4 * dense + 0.2 * calm,
  };
}

/** The journeys that run into the river: they need water under the ground's flight line (0.43.0 2.2a hook). */
const WET = Object.freeze(['dive']); // 0.43.0 2.2a hook

export function journeyBetween(from, to, wet = true) { // 0.43.0 2.2a hook (wet)
  if (!wet && WET.includes((moduleOf(to).journey ?? moduleOf(from).journey)?.kind)) return null; // 0.43.0 2.2a hook
  const into = moduleOf(to).journey;
  if (into && into.from === from && to !== from) return { kind: into.kind, reverse: false };
  const back = moduleOf(from).journey;
  if (back && back.from === to && to !== from) return { kind: back.kind, reverse: true };
  return null;
}

/** The resting value of the hooks: the identity. */
export const IDENTITY = (node) => node;
const noRise = () => 0;

export function createWorldRuntime(ctx, modules = createModules()) {
  ctx.world = {
    kind: 'ground', off: modules.ground.off ?? [], vertex: IDENTITY, colour: IDENTITY, post: IDENTITY,
  };
  let current = modules.ground;
  let built = false;
  // the budget's `wfx` for the visit: read at its first frame after `build`, then kept
  let wfx = null;
  // what a module's `update` is handed: the layers' frame and `wfx` (one object, rewritten each frame)
  const view = {};
  const reset = () => {
    ctx.world.vertex = IDENTITY;
    ctx.world.colour = IDENTITY;
    ctx.world.post = IDENTITY;
  };
  const free = () => {
    if (built) current.dispose(ctx);
    built = false;
  };
  return {
    get kind() { return current.name; },
    get module() { return current; },
    /** The layer names the world on show hides. */
    get off() { return current.off; },
    /** Whether the world on show draws its own effects (an abstract world whose visit read `wfx` on). */
    get effects() { return current.name !== 'ground' && wfx === true; },

    /** Leave the world on show for `kind` (an unknown kind is the ground); call `build` next. */
    select(kind) {
      free();
      current = Object.hasOwn(modules, kind) ? modules[kind] : modules.ground;
      ctx.world.kind = current.name;
      ctx.world.off = current.off ?? [];
      reset();
    },

    /** The world's body for `seed`, after the layers are built: its flight line (the ground's, else the river's, by default:
     * 0.43.0 2.2a hook) goes on the terrain seam, its land hooks to the land, its post hook to the chain. */
    build(seed) {
      free();
      reset();
      wfx = null;
      current.build(ctx, seed);
      built = true;
      const seam = ctx.terrain;
      if (seam) {
        const f = current.flight(seam);
        seam.flightX = f?.flightX ?? seam.ground?.flightX ?? ((z) => seam.riverX(z)); // 0.43.0 2.2a hook: the land's own line
        seam.flightY = f?.flightY ?? noRise;
        seam.groundY = f ? (f.groundY ?? noRise) : (seam.ground?.groundY ?? noRise); // 0.43.0 2.2a hook
        seam.floorAt = f?.floorAt ?? null; // 0.43.0 2.7 hook: the world's own floor for the journey camera, null = land
      }
      ctx.land?.applyWorld?.();
      ctx.chain?.applyWorld?.();
    },

    update(frame) {
      wfx ??= frame.budget?.wfx !== false;
      Object.assign(view, frame);
      view.wfx = wfx;
      current.update(ctx, view);
    },

    dispose() {
      free();
    },
  };
}
