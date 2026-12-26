/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The centre piece's layer (named `hero` in layers.js, the name the bisect switch `nohero` and the checks know): it
// hosts the kind on show, picks which kind a section shows, swaps on the VJ's ask and publishes `ctx.hero`. A kind is
// `{ name, group, object, build(ctx, seed), update(ctx, frame), dispose(ctx), record(out), free?(), adopt?(ctx) }`
// (hero.js is `sphere`, layers/centre/<kind>.js the others); `build` runs when the kind is picked, `record(out)`
// fills the `ctx.hero` record (centre.js `HERO_FIELDS`) after each of its updates. A kind with no module yet
// (`FACTORIES` holds null) draws the sphere under its own name and says so once in the log.
//
//   centreLayer(ctx)           the layer: `{ name, group, object, build(seed), update(frame), dispose(), probe(),
//                              state(), centre }`
//   createCentre(ctx, opts)    the same with `opts`: `factories` (name -> `(ctx) => kind` or null), `log`, `forced`
//   FACTORIES                  the kinds that have a module
//
// `centre` (the layer's handle): `{ shown, want, active, warm: { name, ready } | null, swap(name), prepare(name),
// prepareWorld(kind, seed, sections) }`. The pick is the director's: section number `frame.director.sections` in
// `ctx.world.kind` (centre.js `centreAt`); a frame that resets (the first after a build, `dt` 0: a still, a probe)
// shows it at once. A live pick waits for the VJ's `vj-centre` event, which the conductor sends on the first downbeat
// after the section changed, under its flash (`swap(name)`); with no VJ answering, the host takes it on the second bar
// change after the pick moved (the VJ's own swap comes on the first). While the twin still compiles, a live frame keeps
// the kind on show (`takeReady`), up to `HUNG_BARS` for a compile that never ends. `vj-centre-warm` (`name`, or null
// to let go) and `layers.prepare` (`prepareWorld`: the pick the next world will show) build the next kind ahead, each
// in a slot of its own.
//
// Warm-up is a scratch twin (as worlds/index.js `prepare`): the kind is built on a stage context (its own scene,
// `world`, `terrain` and `land` objects layered over the live ones, so a hook it sets on `ctx.land` or `ctx.world`
// never reaches the live scene) and compiled there. A kind sets a hook by assignment on the context it was given
// (`ctx.land.bars = ...`), never through a method call that reaches the live object: the stage's `land` and `world`
// are layered copies, and only an assignment stays on them. Showing the kind takes the twin itself: its object leaves
// the stage scene for the layer, its stage hands every property back to the live context (`live` false), and the
// kind's optional `adopt(ctx)` puts on the live context what the stage kept apart (landbars wires the live land with
// the spare rings it compiled). The materials and objects shown are the ones compiled ahead, so the take builds no
// node graph (three keys a node build by the material, and by the object for a mesh drawn by count). A kind with no
// twin is built fresh on the live context. Whatever retires a twin that is not taken (a dropped one, a second one for
// the same kind) disposes its module at once; its geometries, materials and textures hold their `dispose` back, and
// what the kind frees in `free()` (render targets and textures it made outside its materials) waits, until the
// compile that reads them has settled. A kind's `dispose` must leave what `free` frees alone.
//
// The sphere is never a twin of its own: the first time another kind takes the centre from a sphere that has not
// drawn yet, the host compiles the sphere's own parts once until it has drawn. Clones of its meshes, lines, points and
// sprites (sharing its geometries and materials, all visible, none drawn) go in a stage scene, as a twin's object
// does, because a compile skips what is hidden and the live parts are hidden or shown by the hero's state. The clones
// stay until a live part has drawn, so the programs they hold are in the renderer's cache when the live parts first
// draw; after that the sphere is drawn (`drawn`) and its programs stay, whatever kind shows, so nothing is warmed for
// it again.

import { sphereKind } from './hero.js';
import { landbarsKind } from './centre/landbars.js'; // 0.44.0 3.2 hook
import { ribbonKind } from './centre/ribbon.js'; // 0.44.0 3.3 hook
import { monolithKind } from './centre/monolith.js'; // 0.44.0 3.3 hook
import { LINGER_FRAMES } from '../worlds/fill-kit.js';
import {
  CENTRES, centreAt, createHeroRecord, resetHeroRecord,
} from './centre.js';

/** The section count the next world change lands in. With the VJ `vj` given, a section on is counted only while the
 * VJ's own part is `build` (its change waits for the drop) or a drop is pending, and never while a warp or a journey is
 * under way (that change lands in the section on show). With no `vj`, a director `build` or a pending drop counts. */
export const landsIn = (d, vj) => {
  const sections = d?.sections ?? 0;
  if (vj) {
    if (vj.warp?.kind || vj.journey?.kind) return sections;
    return sections + (vj.part === 'build' || d?.pending === 'drop' ? 1 : 0);
  }
  return sections + (d?.section === 'build' || d?.pending === 'drop' ? 1 : 0);
};

/** The kinds that have a module: `name -> (ctx) => kind`; null draws the sphere. */
export const FACTORIES = {
  ribbon: ribbonKind, // 0.44.0 3.3 hook
  monolith: monolithKind, // 0.44.0 3.3 hook
  landbars: landbarsKind, // 0.44.0 3.2 hook
};

/** The resources some twin holds: `r -> { count, own, asked }`, so a resource two twins share is held once and
 * freed by the last release only. */
const HELD = new WeakMap();

/** The bars a live frame keeps the kind on show while the twin of the pick compiles: past any compile that ends
 * (gpu.js lets the line go on after 15 s), so only one that never does is given up on. */
const HUNG_BARS = 16;

/** `scene`'s geometries, materials and the textures of its materials with `dispose` held back until the returned
 * `release()`: a retired twin's programs stay in the renderer's cache while a compile is still reading them. Only
 * what a `dispose` asked for in the meantime is freed then (a resource the twin shares with the live instance, and
 * that nothing asked to free, stays). */
function keepAlive(scene, extra = []) {
  const kept = [];
  const hold = (r) => {
    if (!r || typeof r.dispose !== 'function' || kept.includes(r)) return;
    kept.push(r);
    const held = HELD.get(r);
    if (held) {
      held.count++;
      return;
    }
    const entry = { count: 1, own: Object.getOwnPropertyDescriptor(r, 'dispose') ?? null, asked: false };
    HELD.set(r, entry);
    // not enumerable: three's material cache key reads a material's keys, so a stub it could see would make the live
    // stage's render objects on a shared spare miss the programs the twin compiled, and build them again at the draw
    const stub = () => { entry.asked = true; };
    Object.defineProperty(r, 'dispose', { value: stub, writable: true, configurable: true, enumerable: false });
  };
  scene.traverse((o) => {
    hold(o.isSprite ? null : o.geometry);
    hold(o.material);
    const m = o.material;
    if (m) for (const key of Object.keys(m)) if (m[key]?.isTexture) hold(m[key]);
  });
  for (const r of extra) hold(r);
  return () => {
    for (const r of kept) {
      const entry = HELD.get(r);
      if (--entry.count > 0) continue;
      HELD.delete(r);
      if (entry.own) Object.defineProperty(r, 'dispose', entry.own);
      else delete r.dispose;
      if (entry.asked) r.dispose();
    }
    kept.length = 0;
  };
}

/** A context for a twin to build on: its scene, world hooks, terrain and land mirror are scratch ones (the reads that
 * matter fall through to the live context), so nothing of the scene on show is touched. `live` false hands every
 * property back to the live context. */
function stageFor(ctx, fx) {
  const { T } = ctx;
  const scene = new T.Scene();
  if (ctx.scene.background?.clone) scene.background = ctx.scene.background.clone();
  const world = ctx.world ? Object.create(ctx.world) : { kind: 'prepared' };
  const terrain = ctx.terrain ? Object.create(ctx.terrain) : null;
  const land = ctx.land ? Object.create(ctx.land, { mirror: { value: null } }) : null;
  const atmo = ctx.atmo ? Object.create(ctx.atmo, { wfx: { value: fx } }) : ctx.atmo;
  const stage = Object.create(ctx);
  stage.live = true;
  const own = {
    scene, world, terrain, land, atmo,
  };
  for (const key of Object.keys(own)) {
    Object.defineProperty(stage, key, { get: () => (stage.live ? own[key] : ctx[key]), enumerable: true });
  }
  return stage;
}

export function createCentre(ctx, {
  factories = FACTORIES,
  log = (text) => globalThis.console?.info?.(text),
  forced = ctx.centreWord ?? null,
} = {}) {
  const { T } = ctx;
  const object = new T.Group();
  const sphere = sphereKind(ctx);
  object.add(sphere.object);
  const record = createHeroRecord();
  const told = new Set();
  let seed = 0;
  let active = sphere;
  let activeTwin = null; // the twin on show as the active kind (null: built here, or the sphere)
  let shown = 'sphere';
  let want = 'sphere';
  let first = true;
  // what the pick was made for, and the bar it was first found different from the one on show
  let atSections = -1;
  let atWorld = null;
  let pendingBar = null;
  let pendingBars = 0;
  let lastBar = 0;
  // whether the page's budget lets the worlds' effects run (the last live frame's word), and whether this frame is
  // a live one
  let effects = ctx.budgetWfx !== false;
  let looping = false;
  // the kind a live frame asked for whose twin is still compiling (null: none)
  let asked = null;
  // the world the next change goes to, as the last `prepareWorld` named it (`kind` null: none), and the section count
  // its pick was made for: a section change before the switch moves the pick, and the twin is made again for it
  const worldAsk = { kind: null, seed: 0, sections: 0 };
  // the twins built ahead, one slot for the VJ's ask and one for the next world's pick, so neither drops the other,
  // and one for the sphere's own parts (the seed does not matter to it): `{ name, seed, kind, stage, ready, done }`
  const slots = { vj: null, world: null, sphere: null };
  // whether a part of the live sphere has been drawn: its programs are made then and stay
  let drawn = false;
  // retired twins whose resources linger: `{ finish, was, left }`
  const lingering = [];

  const factoryOf = (name) => (name === 'sphere' ? null : factories[name] ?? null);

  // the live sphere's meshes, lines and sprites, and whether its update has set which of them show (they all do before)
  const parts = [];
  let updated = false;
  sphere.object.traverse((o) => {
    if (o.isMesh || o.isLine || o.isPoints || o.isSprite) parts.push(o);
  });

  /** Whether the live sphere is on show with a part visible (it draws), which is then noted; with the sphere not on
   * show any more a twin of it is done as well. */
  const sphereSettled = () => {
    if (shown !== 'sphere') return true;
    if (!updated || !sphere.object.visible) return false;
    for (let i = 0; i < parts.length; i++) {
      if (parts[i].visible) {
        drawn = true;
        return true;
      }
    }
    return false;
  };

  /** The twin of the sphere's own parts: a clone of each mesh, line and sprite (the geometry and material shared, the
   * instances copied), visible and never drawn, for a compile to reach what the hero's state hides. */
  function sphereTwin() {
    const group = new T.Group();
    const clones = [];
    for (const o of parts) {
      const c = o.clone(false);
      c.visible = true;
      c.frustumCulled = false;
      clones.push(c);
      group.add(c);
    }
    return {
      name: 'sphere',
      group: 'base',
      object: group,
      settled: sphereSettled,
      build() {},
      update() {},
      record() {},
      dispose() {},
      // the clones' render objects (and the programs they hold) go once the compile has settled
      free() {
        for (const c of clones) c.dispatchEvent({ type: 'dispose' });
        clones.length = 0;
      },
    };
  }

  /** Retire a twin: its module at once, its GPU resources once the compile that reads them has settled (and, when
   * `linger`, a few frames after it was taken). */
  function retire(was, linger) {
    const release = keepAlive(was.stage.scene);
    was.stage.scene.remove(was.kind.object);
    was.kind.dispose(was.stage);
    was.stage.live = false;
    const finish = () => {
      release();
      was.kind.free?.();
    };
    if (linger) lingering.push({ finish, was, left: LINGER_FRAMES, until: was.kind.settled ?? null });
    else if (was.ready) finish();
    else was.done.then(finish);
  }

  /** Let go of the twin in a slot (every slot when none is named). */
  function dropWarm(slot) {
    if (!slot) {
      dropWarm('vj');
      dropWarm('world');
      dropWarm('sphere');
      return;
    }
    const was = slots[slot];
    if (!was) return;
    slots[slot] = null;
    retire(was, false);
  }

  /** The twin built ahead for `name` and the current seed, if either slot holds one. */
  const warmFor = (name) => {
    if (name === 'sphere') return slots.sphere;
    return [slots.vj, slots.world].find((w) => w && w.name === name && w.seed === seed) ?? null;
  };

  /** Build the kind `name` ahead as a twin (a name with no module, or the one on show, builds nothing; `world`: a
   * world change rebuilds the one on show, so it is built too). */
  function prepare(name, world = false) {
    const slot = world ? 'world' : 'vj';
    if (name === null || name === undefined) {
      dropWarm(slot);
      return;
    }
    const held = slots[slot];
    if (held && held.name === name && held.seed === seed) return;
    dropWarm(slot);
    const make = factoryOf(name);
    if (!make || (!world && name === shown)) return;
    warm(slot, name, make, world);
  }

  /** Whether a kind shown now (`world`: with the next world) has the worlds' effects (a visit begun without them stays
   * without). */
  const effectsOf = (world) => effects && (world || ctx.atmo?.wfx !== false);

  /** The budget gave the worlds' effects up, or took them back: a twin whose materials follow them is made again. */
  function refit() {
    const was = seed;
    for (const slot of ['vj', 'world']) {
      const old = slots[slot];
      if (old?.kind.byEffects !== true || old.effects === effectsOf(slot === 'world')) continue;
      dropWarm(slot);
      seed = old.seed;
      warm(slot, old.name, factoryOf(old.name), slot === 'world');
      seed = was;
    }
  }

  /** Make a twin with `make` in `slot` and compile it on its stage. */
  function warm(slot, name, make, world) {
    const fx = effectsOf(world);
    const stage = stageFor(ctx, fx);
    stage.nextWorld = world; // 0.44.0 3.2 hook (a kind wires what it warms for the next world's land hooks)
    const kind = make(stage);
    try {
      kind.build(stage, seed);
      stage.scene.add(kind.object);
    } catch (error) {
      kind.dispose?.(stage);
      kind.free?.();
      return;
    }
    const made = {
      name, seed, kind, stage, effects: fx, ready: true, done: null,
    };
    slots[slot] = made;
    if (ctx.gpu?.compile) {
      made.ready = false;
      made.done = Promise.resolve(ctx.gpu.compile(stage.scene, ctx.camera)).catch(() => {});
      made.done.then(() => { made.ready = true; });
    }
  }

  /** The twin of the pick the world `kind` of `nextSeed` shows in section number `sections`. A twin is for the seed it
   * was built for: the build that follows takes it when the pick is the one. */
  function prepareFor(kind, nextSeed, sections) {
    const was = seed;
    seed = nextSeed;
    prepare(forced ?? centreAt(nextSeed, sections, kind), true);
    seed = was;
  }

  /** Take the kind off the scene and free it (the sphere stays built, only hidden). */
  function unmount() {
    if (active === sphere) return;
    object.remove(active.object);
    const was = activeTwin;
    activeTwin = null;
    // a twin taken before its compile settled keeps its resources until that compile ends
    const release = was && !was.ready ? keepAlive(active.object, active.held?.()) : null;
    active.dispose(ctx);
    if (release) {
      const kind = active;
      was.done.then(() => {
        release();
        kind.free?.();
      });
    } else {
      active.free?.();
    }
    active = sphere;
  }

  /** The kind `name` is taken: the twin built ahead for it is handed back (the caller shows it), a second one for it
   * goes at once. The sphere's own parts are retired and linger a few frames (null). */
  function takeWarm(name) {
    if (name === 'sphere') {
      const w = slots.sphere;
      slots.sphere = null;
      if (w) retire(w, true);
      return null;
    }
    const twin = warmFor(name);
    if (!twin) return null;
    for (const slot of ['vj', 'world']) {
      const w = slots[slot];
      if (w && w.name === name && w.seed === seed) {
        slots[slot] = null;
        if (w !== twin) retire(w, false);
      }
    }
    return twin;
  }

  /** Show the kind `name` now: the twin built ahead is the instance (its object and materials are the ones compiled),
   * else one is built here on the live context. */
  function show(name) {
    if (name === shown) return;
    const was = active;
    if (!drawn && was === sphere) sphereSettled();
    unmount();
    const twin = takeWarm(name);
    const make = factoryOf(name);
    if (make) {
      let kind;
      activeTwin = twin;
      if (twin) {
        kind = twin.kind;
        twin.stage.scene.remove(kind.object);
        twin.stage.live = false;
        // a twin taken before its compile settled holds its resources from the take (adopt may dispose a variant)
        if (!twin.ready) twin.done.then(keepAlive(kind.object, kind.held?.()));
        kind.adopt?.(ctx, !looping || effects);
      } else {
        kind = make(ctx);
        kind.build(ctx, seed);
      }
      object.add(kind.object);
      active = kind;
      // the sphere is hidden before it drew: compile its parts once, so its first draw finds the programs
      if (was === sphere && !drawn && !slots.sphere) warm('sphere', 'sphere', sphereTwin, false);
    } else if (name !== 'sphere' && !told.has(name)) {
      told.add(name);
      log(`voidgarden: centre ${name} has no module yet, drawing the sphere`);
    }
    if (active !== was) {
      resetHeroRecord(record);
      // the sphere comes back from a hide with its eased state fresh (its first update snaps)
      if (active === sphere) sphere.build(ctx, seed);
    }
    sphere.object.visible = active === sphere;
    shown = name;
  }

  /** The live ask for `name`: shown once its twin (made now when none was) has compiled, so no frame builds the kind.
   * Whether the ask is done with. */
  function takeReady(name) {
    if (forced !== null || name === shown || !CENTRES.includes(name)) return true;
    if (factoryOf(name) && !warmFor(name)) prepare(name);
    if (warmFor(name)?.ready === false) return false;
    show(name);
    return true;
  }

  /** The VJ's ask: show `name` now (under its flash). False when a debug word holds one kind or the name is unknown. */
  function swap(name) {
    if (forced !== null || !CENTRES.includes(name)) return false;
    show(name);
    return true;
  }

  const handle = {
    get shown() { return shown; },
    get want() { return want; },
    get active() { return active.name; },
    get warm() {
      const w = slots.vj ?? slots.world;
      return w ? { name: w.name, ready: w.ready } : null;
    },
    /** The compile of the sphere's parts, made when another kind first took the centre from it: `{ ready }` or null. */
    get sphereWarm() { return slots.sphere ? { ready: slots.sphere.ready } : null; },
    swap,
    prepare: (name) => prepare(name),
    /** Whether the twin of the pick the world of `nextSeed` will show is still compiling (the switch waits for it). */
    worldWaiting: (nextSeed) => slots.world !== null && slots.world.seed === nextSeed && !slots.world.ready,
    /** Build the kind the next world will show (`kind`, `seed`, the director's section count) ahead; null lets go. */
    prepareWorld(kind, nextSeed, sections = 0) {
      if (kind === null || kind === undefined) {
        worldAsk.kind = null;
        if (kind === null) dropWarm('world');
        return;
      }
      worldAsk.kind = kind;
      worldAsk.seed = nextSeed;
      worldAsk.sections = sections;
      prepareFor(kind, nextSeed, sections);
    },
  };

  return {
    name: 'hero',
    group: 'base',
    object,
    centre: handle,
    probe: () => sphere.probe(),
    state: () => ({
      ...sphere.state(), centre: shown, centreActive: active.name, centreWant: want,
    }),
    build(next) {
      for (const slot of ['vj', 'world']) if (slots[slot] && slots[slot].seed !== next) dropWarm(slot);
      unmount();
      sphere.object.visible = true;
      shown = 'sphere';
      want = 'sphere';
      first = true;
      atSections = -1;
      atWorld = null;
      pendingBar = null;
      asked = null;
      worldAsk.kind = null;
      seed = next;
      sphere.build(ctx, next);
    },
    update(frame) {
      looping = frame.looping === true;
      if (looping && frame.budget && effects !== (frame.budget.wfx !== false)) {
        effects = !effects;
        refit();
      }
      const d = frame.director;
      const sections = d?.sections ?? 0;
      const world = ctx.world?.kind ?? 'ground';
      if (first || sections !== atSections || world !== atWorld) {
        atSections = sections;
        atWorld = world;
        want = forced ?? centreAt(seed, sections, world);
        pendingBar = null;
        pendingBars = 0;
      }
      if (first) {
        for (const slot of ['vj', 'world']) if (slots[slot] && slots[slot].name !== want) dropWarm(slot);
        // the sphere is on show from the build: its twin is taken with the first update
        if (want === 'sphere' && shown === 'sphere') takeWarm('sphere');
      }
      // a change of the section it lands in while a world waits for its switch: its pick is the new one
      if (worldAsk.kind !== null && forced === null) {
        const lands = landsIn(d, frame.vj);
        if (lands !== worldAsk.sections) {
          worldAsk.sections = lands;
          prepareFor(worldAsk.kind, worldAsk.seed, lands);
        }
      }
      const events = frame.events;
      for (let i = 0; events && i < events.length; i++) {
        const e = events[i];
        if (e.type === 'vj-centre') {
          if (frame.looping === true) asked = e.name;
          else swap(e.name);
        }
        if (e.type === 'vj-centre-warm' && forced === null) prepare(e.name);
      }
      if (asked !== null && takeReady(asked)) asked = null;
      if (want !== shown) {
        // a still shows its pick at once; a live frame of no time (a bullet, a stutter) waits as any live frame does
        if (first || (frame.dt === 0 && frame.looping !== true)) {
          show(want);
        } else {
          const bar = d ? Math.floor((d.beat ?? 0) / 4) : 0;
          if (pendingBar === null) {
            pendingBar = bar;
            lastBar = bar;
          } else if (bar !== lastBar) {
            lastBar = bar;
            pendingBars++;
            if (pendingBars >= HUNG_BARS || (pendingBars >= 2 && frame.looping !== true)) show(want);
            else if (pendingBars >= 2 && !takeReady(want)) asked = want;
          }
        }
      }
      first = false;
      for (let i = lingering.length - 1; i >= 0; i--) {
        const l = lingering[i];
        if (l.was.ready && (l.until === null || l.until()) && --l.left <= 0) {
          lingering.splice(i, 1);
          l.finish();
        }
      }
      active.update(ctx, frame);
      if (active === sphere) {
        updated = true;
        if (!drawn && shown === 'sphere') sphereSettled();
      }
      active.record(record);
      ctx.hero = record;
    },
    dispose() {
      worldAsk.kind = null;
      dropWarm();
      unmount();
      for (const l of lingering.splice(0)) l.finish();
      sphere.dispose(ctx);
    },
  };
}

export const centreLayer = (ctx) => createCentre(ctx);
