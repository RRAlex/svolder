/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's atmosphere layer: one atmosphere over whichever world shows (layers/atmosphere-kinds.js: the table and
// the seeded picks; layers/atmo/<name>.js: one module for each kind). A visit to a world carries one about two times
// in three, picked from the world's seed, its kind, the visit's number and the music; a section change within a visit
// that has none may roll one in over a bar. The layer builds a kind's module only when it is picked; a module's heavy
// parts run only while `ctx.atmo.wfx` (the budget's `wfx`, read at the visit's start and kept).
//
//   KINDS                  the modules' factories by name (the table a new kind adds a row to)
//   atmosphereLayer(ctx, { asked, kinds })
//                          the layer factory; `asked` the debug word's name (`atmo:<name>`; `none` for no atmosphere),
//                          `kinds` the modules' table (the checks' fakes)
//
// A kind module is `{ name, build(ctx, seed), update(ctx, frame, k), dispose(ctx), extras, warm?(ctx, on) }`. It is
// handed the scene's context, with `ctx.atmo` the atmosphere's own record: `root` (the group its objects go into),
// `post` (a post hook `(colour, full, tex) => node` it may set: the world's hook is drawn first, then this one on its
// colour; `tex` is the picture before the world's hook, null when the world has a hook of its own),
// `wfx`, `warm` (true while the objects are made only to be compiled) and `rolled` (true for a roll-in), `hook(name,
// make)` (a post hook made once for the layer), `hooked(name)` and `identity`. `update` runs after the sky has written
// its light (and may write over it: `ctx.env`, `ctx.u.dim`), with `k` 0 to 1 the roll-in. `build` makes objects and
// writes no uniform of the scene; `update` is only called on the world on show.
//
// `ctx.atmo` also carries what worlds/index.js reads: `scratch()` (a record for a context that builds beside the
// scene), `prepare(kind, seed, frame)` (the next visit's atmosphere made ahead: `{ name, root, post, release() }` or
// null) and `compose(world, own)` (the post hook of a world and of the atmosphere, one function for each pair).
//
// A still (`build(seed, still)`, the scene's frame for a seed) takes the pure pick of the seed and the world, so the
// same seed draws the same atmosphere whatever the live scene was doing; the live scene keeps what it picked for each
// seed and world (revisiting one brings the same atmosphere back) and never carries one atmosphere into the next visit.

import { ASKED } from '../debug.js';
import { IDENTITY } from '../worlds/index.js';
import { composeHook } from '../tsl/atmosphere.js';
import {
  ATMOS, pickAtmo, rollIn, rollPick,
} from './atmosphere-kinds.js';
import { createAsh } from './atmo/ash.js'; // 0.44.0 2.2 hook
import { createNoir } from './atmo/noir.js';
import { createSandstorm } from './atmo/sandstorm.js'; // 0.44.0 2.2 hook
import { createSnow } from './atmo/snow.js'; // 0.44.0 2.2 hook
import { createStorm } from './atmo/storm.js';
import { createBlacklight } from './atmo/blacklight.js'; // 0.44.0 2.3 hook
import { createNeonRain } from './atmo/neonrain.js'; // 0.44.0 2.3 hook

export const KINDS = Object.freeze({
  storm: createStorm,
  noir: createNoir,
  neonrain: createNeonRain, // 0.44.0 2.3 hook
  blacklight: createBlacklight, // 0.44.0 2.3 hook
  snow: createSnow, // 0.44.0 2.2 hook
  ash: createAsh, // 0.44.0 2.2 hook
  sandstorm: createSandstorm, // 0.44.0 2.2 hook
});

/** The picks the live scene keeps (a seed and a world), at most. */
const PICKS_MAX = 96;

/** No events (a frame without any, read every frame while a visit waits for a section change). */
const NO_EVENTS = Object.freeze([]);

/** A roll-in's length when the tempo is not known, seconds. */
const ROLL_S = 2;

export const atmosphereLayer = (ctx, { asked: askedWord = ASKED?.atmo ?? null, kinds = KINDS } = {}) => {
  let asked = askedWord;
  const { T, S } = ctx;
  // the names with a module: a pick is made among them
  const AVAILABLE = Object.freeze(ATMOS.filter((name) => Object.hasOwn(kinds, name)));
  const root = new T.Group();
  const hooks = new Map();
  const composed = new WeakMap();
  const atmo = {
    root,
    post: IDENTITY,
    identity: IDENTITY,
    wfx: ctx.budgetWfx !== false,
    warm: false,
    rolled: false,
    name: null,
    k: 0,
    look: null,
    ashLook: null,
    hook(name, make) {
      if (!hooks.has(name)) hooks.set(name, make());
      return hooks.get(name);
    },
    hooked: (name) => hooks.get(name) ?? null,
    scratch: () => ({
      root: new T.Group(), post: IDENTITY, identity: IDENTITY, wfx: atmo.wfx, warm: true, rolled: false, name: null, k: 0, held: null,
      hook: atmo.hook, hooked: atmo.hooked,
    }),
    compose(world, own = atmo.post) {
      if (!own || own === IDENTITY) return world;
      let byWorld = composed.get(own);
      if (!byWorld) composed.set(own, byWorld = new WeakMap());
      let hook = byWorld.get(world);
      if (!hook) byWorld.set(world, hook = composeHook(S, world, own, IDENTITY));
      return hook;
    },
  };
  ctx.atmo = atmo;

  // the live visit: the module on show, the picks kept for the seeds and worlds seen, the visit's number
  let current = null;
  let liveKey = null;
  let liveName = null;
  let visit = 0;
  const picks = new Map();
  let energy = 0.3;
  // the budget's word as the layer was made with it (a page's first visit), then the one each update reads
  let wfxNow = ctx.budgetWfx !== false;
  let pending = null;
  let rolling = null;
  // the atmosphere made ahead and not yet taken or released: the build of the same visit adopts it
  let prepared = null;

  const forcedName = () => {
    if (!asked) return undefined;
    return asked !== 'none' && Object.hasOwn(kinds, asked) ? asked : null;
  };
  const keyOf = (seed, kind) => `${seed}|${kind}`;
  const remember = (key, name) => {
    picks.set(key, name);
    if (picks.size > PICKS_MAX) picks.delete(picks.keys().next().value);
  };

  /** The atmosphere of the live visit `seed` of `kind`: the one kept for it, else a new pick. */
  function livePick(seed, kind) {
    const key = keyOf(seed, kind);
    if (key !== liveKey) {
      visit = liveKey === null ? 0 : visit + 1;
      // a visit kept from before that would repeat the visit just shown is picked again (never two in a row)
      if (picks.get(key) && picks.get(key) === liveName) picks.delete(key);
      liveKey = key;
    }
    if (!picks.has(key)) remember(key, pickAtmo(seed, visit, kind, energy, liveName, AVAILABLE));
    liveName = picks.get(key);
    return liveName;
  }

  function stop() {
    if (!current) return;
    const { module } = current;
    module.dispose(ctx);
    current = null;
    root.visible = true;
    atmo.name = null;
    atmo.post = IDENTITY;
    atmo.k = 0;
    atmo.rolled = false;
    // the dimming the storm wrote goes with it (an eclipse writes it again the frame it has one)
    if (ctx.u?.dim) ctx.u.dim.value = 0;
  }

  function start(name, seed, rolled) {
    if (!name || !Object.hasOwn(kinds, name)) return;
    const module = kinds[name]();
    atmo.name = name;
    atmo.wfx = wfxNow;
    atmo.rolled = rolled;
    // a roll-in is the live visit's atmosphere from now on (the next visit never repeats it)
    if (rolled) liveName = name;
    // a roll-in is compiled before it rises (its rare draws shown for the compile), so no frame holds for it
    const compile = rolled && ctx.gpu?.compile && ctx.scene && ctx.camera ? ctx.gpu.compile : null;
    atmo.warm = compile !== null;
    module.build(ctx, seed);
    atmo.warm = false;
    current = { name, module, seed, k: rolled ? 0 : 1, ready: compile === null };
    if (compile) {
      const mine = current;
      // its objects are in the live scene: out of sight but for the moment the compile reads the scene, else the next draw builds them
      const show = (on) => {
        if (current !== mine) return;
        root.visible = on;
        module.warm?.(ctx, on);
      };
      const done = () => {
        mine.ready = true;
        if (current !== mine) return;
        root.visible = true;
        module.warm?.(ctx, false);
      };
      show(false);
      Promise.resolve(compile(ctx.scene, ctx.camera, show)).then(done, done);
    }
  }

  /** Take the atmosphere made ahead when it is this visit's (same kind of module, seed, world and effects): its objects
   * move from the scratch group to the live one and its module becomes the live one, so the first draw only swaps. */
  function adopt(name, seed, kind) {
    const p = prepared;
    if (!p || p.taken || !name || p.name !== name || p.seed !== seed || p.kind !== kind || p.wfx !== wfxNow) return false;
    prepared = null;
    p.taken = true;
    for (const child of [...p.scratch.root.children]) root.add(child);
    atmo.name = name;
    atmo.wfx = wfxNow;
    atmo.rolled = false;
    atmo.post = p.scratch.post;
    p.module.warm?.(ctx, false);
    current = {
      name, module: p.module, seed, k: 1, ready: true,
    };
    return true;
  }

  const layer = {
    name: 'atmosphere',
    group: 'base',
    object: root,

    /** Take `on` as the budget's `wfx` now, for the visit that is built next (a still reads its own budget, not the page's). */
    setWfx(on) { // 0.46.0 G1 fix A hook
      wfxNow = on !== false;
      atmo.wfx = wfxNow;
    },

    /** The atmosphere of the world `seed` of the kind `ctx.world.kind` (the layers' build runs after the world is selected). */
    build(seed, still = false) {
      stop();
      rolling = null;
      pending = null;
      const forced = forcedName();
      const kind = ctx.world?.kind ?? 'ground';
      let name;
      if (forced !== undefined) name = forced;
      else if (still) name = pickAtmo(seed, 0, kind, 0.3, null, AVAILABLE);
      else name = livePick(seed, kind);
      pending = { seed, kind };
      // a still never takes what the live scene made ahead (its picture is the seed's alone)
      if (still || !adopt(name, seed, kind)) start(name, seed, false);
    },

    update(frame) {
      energy = frame.director?.groove?.energy ?? energy;
      if (frame.budget) wfxNow = frame.budget.wfx !== false;
      const dt = frame.dt ?? 0;
      // a section change within a visit with none may roll one in over a bar
      if (!current && !rolling && pending && frame.looping === true && forcedName() === undefined) {
        const events = frame.events ?? NO_EVENTS;
        for (let i = 0; i < events.length; i++) {
          const e = events[i];
          if (e.type !== 'section') continue;
          const sections = frame.director?.sections ?? 0;
          const level = Math.min(frame.vj?.level ?? 1, frame.u?.light ?? 1);
          if (level > 0 && rollIn(pending.seed, sections)) {
            const name = rollPick(pending.seed, sections, pending.kind, energy, AVAILABLE);
            // never the name already made ahead for the next visit: that visit's build adopts it
            if (name && name !== prepared?.name) rolling = { name, seed: pending.seed, bar: 240 / Math.max(frame.director?.bpm ?? 120, 30) };
          }
          break;
        }
      }
      if (rolling) {
        start(rolling.name, rolling.seed, true);
        if (current) current.bar = rolling.bar;
        rolling = null;
      }
      if (!current) return;
      if (current.ready && current.k < 1) current.k = Math.min(1, current.k + dt / (current.bar ?? ROLL_S));
      current.module.update(ctx, frame, current.k);
    },

    /** The next visit's atmosphere, made ahead (see the header). */
    prepare(kind, seed, frame) {
      const forced = forcedName();
      let name;
      if (forced !== undefined) name = forced;
      else {
        const key = keyOf(seed, kind);
        if (key === liveKey) return null;
        if (picks.get(key) && picks.get(key) === liveName) picks.delete(key);
        if (!picks.has(key)) {
          remember(key, pickAtmo(seed, liveKey === null ? 0 : visit + 1, kind, frame?.director?.groove?.energy ?? energy, liveName, AVAILABLE));
        }
        name = picks.get(key);
      }
      if (!name || !Object.hasOwn(kinds, name) || name === current?.name) return null;
      const module = kinds[name]();
      const scratch = atmo.scratch();
      scratch.held = [];
      scratch.wfx = frame?.budget ? frame.budget.wfx !== false : wfxNow;
      const stage = Object.create(ctx);
      stage.atmo = scratch;
      module.build(stage, seed);
      const record = {
        name, seed, kind, module, scratch, wfx: scratch.wfx, taken: false,
      };
      prepared = record;
      return {
        name,
        root: scratch.root,
        post: scratch.post,
        // the frees the module held back (geometries, materials, render objects, tables): the caller defers them; a
        // module the build adopted is the live one and frees nothing
        release() {
          if (prepared === record) prepared = null;
          if (record.taken) return [];
          module.dispose(stage);
          return scratch.held;
        },
      };
    },

    /** Force the atmosphere `word` (a name or `none`; null lets the picks go on) from the next build, as the debug word does
     * (for the checks). */
    force(word) {
      asked = word;
    },

    /** The first compile shows the lightning and the like (the scene wraps it: `ctx.skyWarm`). */
    warm(on) {
      current?.module.warm?.(ctx, on);
    },

    dispose() {
      stop();
    },
  };

  // what the world runtime reads from the record (worlds/index.js asks `ctx.atmo.prepare`)
  atmo.prepare = (kind, seed, frame) => layer.prepare(kind, seed, frame);

  // the sky's warm-up hook (scene-wire.js asks for it around the first compile) also shows this layer's rare draws
  const skyWarm = ctx.skyWarm;
  ctx.skyWarm = (on) => {
    skyWarm?.(on);
    layer.warm(on);
  };
  return layer;
};
