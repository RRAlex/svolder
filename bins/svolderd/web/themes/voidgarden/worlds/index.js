/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The worlds of Void Garden: the ground and seven others (sky, space, underwater, tunnel, grid, mirror, data),
// each a module (worlds/<kind>.js) the scene shows one at a time. A track's set is a run of worlds without end, each a
// seed; the kind of each is a pure function of the set and the index. Pure: no DOM, no clock, seeded hashes only (the
// runtime touches the layers' context it is handed, nothing else).
//
//   WORLD_KINDS                the kinds in order
//   JOURNEY_KINDS              the continuous moves between two worlds, in order
//   MODULES, moduleOf(kind)    the modules by kind, one shared instance each, for what is fixed about a world
//                              (`name`, `off`, `journey`); an unknown kind is the ground
//   createModules()            -> a fresh module of each kind: the runtime of a mount owns these. Some state
//                              lives at page level (the cave mouth's MOUTH, the fill's form uniform); of it, creating
//                              a runtime resets only tunnel-sponge.js's governor, budget read, visit flag and upcoming record
//   worldOf(seed, index, salt) -> { kind, seed }: world `index` (0, 1, 2...) of the set a track `seed` (and a
//                              new set's `salt`, 0 for the first) makes; world 0 is the ground, every later one
//                              ground about one time in two
//   kindWeights(part, energy)  -> `{ [kind]: weight }`: how much the music leans to each kind; the ground is 1,
//                              calm favours the sky and the sea, a dense drop the tunnel and space
//   journeyBetween(from, to, wet = true)  -> `{ kind, reverse }` when one world has a journey into the other (a
//                              module's `journey: { from, kind }`; `reverse` runs it the other way round), else null;
//                              `wet` false (no water under the ground's line) refuses a dive (0.43.0 2.2a hook)
//   IDENTITY                   the hooks' resting value: `(node) => node`
//   createWorldRuntime(ctx, modules = createModules())
//                              -> `{ prepare(kind, seed, frame), select(kind), build(seed), update(frame), kind, module,
//                              off, dispose() }`; `prepare` makes the next world's objects and materials and compiles
//                              them while the world on show draws, so the `select` and `build` after it find the programs by their code in the renderer's cache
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
//   handOver  `(stage)`, optional: the world made ahead on `stage` is about to be built for real (the `build` of the same seed
//             comes next); the module takes what it compiled off the stage and that build shows it instead of making it again
//   fill      `{ surfaces, pieces, life, window } | null` (worlds/fill.js): the world's surfaces, set pieces and life,
//             drawn by the fill kit (worlds/fill-kit.js), which this runtime builds when the world is picked, makes
//             ahead with `prepare` and hands to the world as `ctx.fill`; null: nothing drawn
// `ctx.world` is `{ kind, off, vertex, colour, post, fillWire }`: the kind on show, the layer names it hides, the hooks
// and the fill's wiring a world sets in `build` (worlds/fill-kit.js; null: none).

import { hashStr, mulberry } from '../rng.js';
import { LINGER_FRAMES, createFillKit } from './fill-kit.js'; // 0.44.0 4.1 hook, 0.44.0 4.1b hook (the kit's warm waits for the same frames)
import { createData } from './data.js';
import { createGrid } from './grid.js';
import { createMirror } from './mirror.js';
import { createSky } from './sky.js';
import { createSpace } from './space.js';
import { createTunnel } from './tunnel.js';
import { resetPage } from './tunnel-sponge.js';
import { createUnderwater } from './underwater.js';

export const WORLD_KINDS = Object.freeze(['ground', 'sky', 'space', 'underwater', 'tunnel', 'grid', 'mirror', 'data']);
export const JOURNEY_KINDS = Object.freeze([
  'climb', 'climb-further', 'dive', 'approach', 'dissolve', 'flip', 'glyph-rise',
]);

/** The chance that a world after a set's first is the ground, in the first six and past them. A scene is short, so a
 * track soon walks past its first six, where no world is the ground by rule: a little more ground there keeps the
 * ground's share of the time between 0.20 and 0.30. */
const GROUND_SHARE = 0.5;
const LATER_GROUND_SHARE = 0.52;

const ABSTRACT = WORLD_KINDS.filter((k) => k !== 'ground');

/** The ground: no layer hidden, the land's flight line (the form's: 0.43.0 2.2a hook), no hooks. */
const createGround = () => Object.freeze({
  name: 'ground',
  fill: null, // 0.44.0 4.1 hook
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

/** The worlds drawn from the text's hash alone: a set's first six. */
const HASHED = 6;

/** A whole number under `of` for world `index`'s `text`. Past the first six the hash is scrambled: texts that differ
 * in their last digit hash evenly spaced, which over a long set repeats kinds in runs. */
const drawOf = (text, index, of) => (index < HASHED ? hashStr(text) % of : Math.floor(mulberry(hashStr(text))() * of));

export function worldOf(seed, index, salt = 0) {
  const own = salt === 0 && index === 0 ? seed : drawOf(`${seed}\u0000${salt}\u0000${index}`, index, 10000) / 100;
  if (index === 0) return { kind: 'ground', seed: own };
  const u = drawOf(`kind:${seed}\u0000${salt}\u0000${index}`, index, 100000) / 100000;
  const share = index < HASHED ? GROUND_SHARE : LATER_GROUND_SHARE;
  if (u < share) return { kind: 'ground', seed: own };
  const at = Math.floor(((u - share) / (1 - share)) * ABSTRACT.length);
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
  resetPage(); // the sponge's page-level state (governor hold, budget read, visit record) belongs to the mount's clock
  ctx.world = {
    kind: 'ground', off: modules.ground.off ?? [], vertex: IDENTITY, colour: IDENTITY, post: IDENTITY,
  };
  ctx.fill = createFillKit(ctx); // 0.44.0 4.1 hook (the kit the world modules and this runtime reach through the record)
  // the land's warmed set is the world made ahead's while it exists, and the spares of landbars on show hold the pair on show
  ctx.fill.busy = () => ahead !== null || compiling > 0 || ctx.land?.bars != null; // 0.44.0 4.1 hook
  let current = modules.ground;
  let built = false;
  // the seed the world on show was built for
  let builtSeed = null;
  // the budget's `wfx` for the visit: read at its first frame after `build`, then kept
  let wfx = null;
  // what a module's `update` is handed: the layers' frame and `wfx` (one object, rewritten each frame)
  const view = {};
  // the world built ahead for `prepare` (null: none): `{ module, seed, wfx, stage }`
  let ahead = null;
  // the compiles of worlds made ahead that have not settled (a build of the layers under one would read what it reads)
  let compiling = 0;
  // the scratch world's geometries and materials a taken world keeps undisposed for a few frames, and the frames gone
  let lingering = null;
  let lingered = 0;
  const reset = () => {
    ctx.world.vertex = IDENTITY;
    ctx.world.colour = IDENTITY;
    ctx.world.post = IDENTITY;
    ctx.world.fillWire = null; // 0.44.0 4.1 hook
  };
  const free = () => {
    if (built) current.dispose(ctx);
    built = false;
    ctx.fill?.free?.(); // 0.44.0 4.1 hook
  };

  /** A context for `module` to build and update once beside the world on show: its scene, world hooks, terrain and
   * land mirror are scratch ones (the reads that matter fall through to the real context), so nothing of the world on
   * show is touched. `stage.live` false hands every property back to the real context. */
  function stageFor() {
    const { T } = ctx;
    const scene = new T.Scene();
    if (ctx.scene.background?.clone) scene.background = ctx.scene.background.clone();
    const world = {
      kind: 'prepared', off: [], vertex: IDENTITY, colour: IDENTITY, post: IDENTITY,
    };
    const terrain = ctx.terrain ? Object.create(ctx.terrain) : null;
    const land = ctx.land ? Object.create(ctx.land, { mirror: { value: null } }) : null;
    const stage = Object.create(ctx);
    stage.live = true;
    const own = {
      scene, world, terrain, land,
    };
    for (const key of Object.keys(own)) {
      Object.defineProperty(stage, key, { get: () => (stage.live ? own[key] : ctx[key]), enumerable: true });
    }
    return stage;
  }

  /** Dispose what a taken world kept: its programs were counted for the scratch world's meshes until now. */
  function letGo() {
    if (!lingering) return;
    release(lingering);
    lingering = null;
  }

  /** Dispose what `keepAlive` kept. */
  function release(kept) {
    for (const [r, own] of kept) {
      if (own) Object.defineProperty(r, 'dispose', own);
      else delete r.dispose;
      r.dispose();
    }
  }

  /** The geometries and materials of `scene`'s objects, with `dispose` turned off until `letGo`: the renderer keeps a
   * compiled program while a material that uses it lives (the cache is by shader code), so the world built for real
   * after its scratch twin finds the programs ready. A sprite's geometry is three's one shared by every sprite. */
  function keepAlive(scene, extra = []) {
    const kept = [];
    const hold = (r) => {
      if (r && typeof r.dispose === 'function' && !kept.some((k) => k[0] === r)) {
        const was = Object.getOwnPropertyDescriptor(r, 'dispose') ?? null;
        kept.push([r, was]);
        // the stub adds no key (an own `dispose` keeps the enumerability it had): a held object's keys stay what they were
        Object.defineProperty(r, 'dispose', {
          value: () => {}, enumerable: was?.enumerable ?? false, configurable: true, writable: true,
        });
      }
    };
    scene.traverse((o) => {
      for (const r of [o.isSprite ? null : o.geometry, o.material]) hold(r);
    });
    extra.forEach(hold); // 0.44.0 2.1 hook (an atmosphere's render objects and tables, freed with the others)
    return kept;
  }

  /** Free a world made ahead: its module's build at once (a module holds one build, and the world on show may be built
   * from it next), the geometries and materials it made once the compile that reads them has settled, and the land's and
   * the chain's warmed for its hooks too when `all` (not when the world is about to be built, which takes them: the
   * scratch twin's resources are then kept 3 updates, see `LINGER_FRAMES`). */
  function dropAhead(all) {
    if (!ahead) return;
    const was = ahead;
    ahead = null;
    // the land's meshes (the rings' own geometry) were only there for the compile to see; a ring takes its material
    // with it, so they are gone before anything of the scratch scene is kept or freed
    for (const mesh of was.meshes ?? []) was.scene.remove(mesh);
    const done = all ? was.done : null;
    if (was.stage) {
      letGo();
      was.stage.taken = !all;
      // a world about to be built keeps the bodies its twin compiled: they leave the stage, so nothing below frees them
      if (!all) was.module?.handOver?.(was.stage);
      const extra = [...(was.atmo?.release() ?? []), ...(was.fill?.release() ?? [])]; // 0.44.0 2.1 hook (the atmosphere's frees wait with the others), 0.44.0 4.1 hook (the fill's too)
      const kept = keepAlive(was.stage.scene, extra);
      if (was.module) was.module.dispose(was.stage);
      was.stage.live = false;
      if (!all) {
        lingering = kept;
        lingered = 0;
      } else if (done) {
        done.then(() => release(kept));
      } else {
        release(kept);
      }
    }
    if (all) {
      ctx.land?.releaseWorld?.(done ?? ctx.fill?.warmDone ?? undefined); // 0.44.0 4.1 hook (the fill's warmed pair is freed after its own compile)
      ctx.fill?.warmLost?.(); // 0.44.0 4.1 hook
      ctx.river?.releaseWorld?.(done); // 0.44.0 G1c hook
      ctx.chain?.releaseWorld?.();
    }
  }
  const api = {
    get kind() { return current.name; },
    get module() { return current; },
    /** The layer names the world on show hides. */
    get off() { return current.off; },
    /** Whether the world on show draws its own effects (an abstract world whose visit read `wfx` on). */
    get effects() { return current.name !== 'ground' && wfx === true; },

    /** Build the world `kind` of `seed` beside the one on show (its objects in a scratch scene, its materials and the
     * land's and the chain's for its hooks compiled without drawing), for the `select` and `build` that follow to
     * take: `frame` is the last frame the world on show was handed (the stage updates once with it, as the world's first
     * frame will). `kind` null lets go of it. Asking again for the same world does nothing (made for the other `wfx`, it is
     * made again: a visit is built with the budget's, and takes no twin of the other); the world on show is
     * not prepared (the ground is, for another seed: its terrain and atmosphere are made ahead). */
    prepare(kind, seed, frame = null) {
      if (kind === null || kind === undefined) {
        dropAhead(true);
        return;
      }
      const module = Object.hasOwn(modules, kind) ? modules[kind] : modules.ground;
      const effects = frame?.budget?.wfx !== false;
      if (ahead && (ahead.module ?? modules.ground) === module && ahead.seed === seed && (!frame || ahead.wfx === effects)) return;
      dropAhead(true);
      // the world on show is not prepared again; the ground of another seed is (its terrain and atmosphere are made ahead),
      // an abstract kind holds one build at a time and is not
      if ((module === current && (module !== modules.ground || seed === builtSeed)) || !frame || !ctx.gpu?.compile || !ctx.land?.warmWorld) return;
      const stage = stageFor(); // 0.44.0 2.1 hook (the ground has a scratch scene too: the next atmosphere is built in it)
      ahead = {
        module: module === modules.ground ? null : module, kind: module.name, seed, wfx: effects, stage, ready: false, done: null, meshes: null, scene: null,
      };
      const made = ahead;
      try {
        let hooks = { vertex: IDENTITY, colour: IDENTITY, post: IDENTITY };
        const bodies = () => {
          module.build(stage, seed);
          const stageView = Object.assign({}, frame);
          stageView.wfx = frame.budget?.wfx !== false;
          stageView.dt = 0;
          module.update(stage, stageView);
          hooks = stage.world;
        };
        // bodies that are handed over are made after the fill and the atmosphere, as a build makes them (things at one depth
        // draw in the order they were made); any other world is built first (the tunnel's build says whether it has a fill)
        if (module !== modules.ground && !module.handOver) bodies();
        const fill = ctx.fill?.prepare?.(module, seed, frame, stage) ?? null; // 0.44.0 4.1 hook (the next world's fill, built on the stage)
        if (fill) made.fill = fill; // 0.44.0 4.1 hook
        const atmo = ctx.atmo?.prepare?.(module.name, seed, frame) ?? null; // 0.44.0 2.1 hook (the next atmosphere, built beside the world)
        if (atmo) {
          made.atmo = atmo;
          stage.scene.add(atmo.root);
        }
        if (module.handOver) bodies();
        if (atmo) hooks = { ...hooks, post: ctx.atmo.compose(hooks.post, atmo.post) };
        // a world that hides the land makes no terrain ahead for the land's cache // 0.44.0 1.4b hook
        if (ctx.fill?.warmed) { // 0.44.0 4.1 hook (the land holds one warmed set: the fill's pair set is freed after its compile, not under it)
          ctx.land.releaseWorld(ctx.fill.warmDone ?? undefined); // 0.44.0 4.1 hook
          ctx.fill.warmLost(); // 0.44.0 4.1 hook
        } // 0.44.0 4.1 hook
        made.scene = stage.scene;
        made.meshes = ctx.land.warmWorld(hooks, (module.off ?? []).includes('land') ? null : seed); // 0.44.0 1.4b hook
        made.meshes.push(...(ctx.river?.warmWorld?.((module.off ?? []).includes('river') ? null : seed) ?? [])); // 0.44.0 G1c hook (the seed's water sheet, made ahead)
        for (const mesh of made.meshes) made.scene.add(mesh);
        const post = ctx.chain?.warmWorld?.(hooks.post) ?? null;
        const compiled = ctx.gpu.compile(made.scene, ctx.camera);
        made.done = Promise.all([compiled, post]).catch(() => {});
        compiling++;
        made.done.then(() => {
          made.ready = true;
          compiling--;
        });
      } catch (error) {
        // a world that cannot be made ahead is built when it is shown, as without `prepare`
        dropAhead(true);
      }
    },

    /** The world made ahead when it was made for the other `wfx` than this budget's (`{ kind, seed }`), else null. */
    outdated(budget) {
      return ahead && budget && ahead.wfx !== (budget.wfx !== false) ? ahead : null;
    },

    /** Whether a world made ahead is still compiling (dropped ones too): a build of the layers waits (the caller holds it a
     * while) rather than block on the link in flight or reset what the compile's node builds read. */
    waiting() {
      return compiling > 0;
    },

    /** Leave the world on show for `kind` (an unknown kind is the ground); call `build` next. */
    select(kind) {
      free();
      current = Object.hasOwn(modules, kind) ? modules[kind] : modules.ground;
      if (ahead && (ahead.module ?? modules.ground) !== current) dropAhead(true);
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
      builtSeed = seed;
      ctx.fill?.build?.(current, seed, ahead?.fill ?? null); // 0.44.0 4.1 hook (a take adopts the fill made ahead, before the drop below frees what was not taken)
      // the world made ahead for this seed hands over its warmed materials; any other is freed
      if (ahead) dropAhead(ahead.seed !== seed || (ahead.module ?? modules.ground) !== current);
      current.build(ctx, seed);
      built = true;
      ctx.fill?.attach?.(); // 0.44.0 4.1 hook (the fill's lives set their hooks on the live context, after the world's build, cold or taken)
      if (ctx.atmo) ctx.world.post = ctx.atmo.compose(ctx.world.post); // 0.44.0 2.1 hook (the atmosphere's post hook after the world's)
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

    /** One frame of the linger: a taken world's scratch resources go after `LINGER_FRAMES` of them (the ground's frames
     * count too: it has no module update). */
    tick() {
      if (lingering && ++lingered > LINGER_FRAMES) letGo();
    },

    update(frame) {
      api.tick();
      wfx ??= frame.budget?.wfx !== false;
      Object.assign(view, frame);
      view.wfx = wfx;
      ctx.fill?.update?.(view); // 0.44.0 4.1 hook (before the world's update: a world reads this frame's run)
      current.update(ctx, view);
    },

    dispose() {
      dropAhead(true);
      letGo();
      free();
    },
  };
  return api;
}
