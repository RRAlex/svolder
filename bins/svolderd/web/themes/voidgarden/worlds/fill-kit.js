/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The fill kit: draws what a world's fill spec (worlds/fill.js) describes. The world runtime (worlds/index.js) owns one
// kit per mount, hands it to the world modules as `ctx.fill`, builds a world's fill when the world is picked and
// makes it ahead beside the world it comes next (the same hand-over as the atmosphere's: a take adopts what was made).
//
//   createFillKit(ctx)    -> the kit: `{ prepare, build, attach, update, free, uniforms, initialPair, hookFor, surface, live }`
//     prepare   builds the fill of `module` for `seed` on the scratch `stage` (its pieces in `stage.scene`) and returns a
//               record `{ module, seed, root, release() }` or null (a module with no fill, or the fill switched off).
//               `release()` hands back the resources the build holds (every geometry, material and mesh under the
//               fill's root, whoever made them) for the caller to free once the compile that reads them has settled,
//               and nothing after a take
//     build     the live fill of `module`/`seed`: the `prepared` record when it is the same module and seed (its root moves
//               to `ctx.scene`, nothing is built), else a new build; the old live fill is freed at once
//     attach    after the world's own build, on the live context, on both paths (cold and taken): each life's `attach`
//     update    one frame (before the world's update): the window of pieces round the camera (a cell is placed once, when
//               it comes into the window), the surface schedule, the life modules
//     free      frees the live fill
//     uniforms  `{ edge, a, b, c, edge2 }`: TSL uniforms made once: where the run on show ends (distance along the flight,
//               units) and the surfaces (indices) of this run (`a`), the next (`b`, to `edge2`, where the next run ends) and the
//               one after it (`c`); a world that sees far blends all three, any other reads `a`, `b` and `edge`; null while
//               the renderer has no TSL
//     initialPair(world, seed)  `{ a, b }` the first run of a visit shows (a forced surface word: that one twice): what a
//               world's build wires its first hook with (the object is scratch: read it at once)
//     hookFor(key, make)  one function per key, made once by `make()` and kept in a small least-recently-used table: the
//               land takes a hook by identity, so a pair's hook must be the same function each time
//     surface   `{ a, b, c, mix, edge, edge2 }` as the last update wrote them (`mix` is the blend at the camera)
//
// The surfaces. The schedule (`runAt`) is a run of 2 to 6 bars of distance, ended early at a section change or after a time
// cap (14 to 24 s, seeded), so a quiet or slow visit changes too. An early end places the boundary `CUT_AHEAD` units in
// front of the camera, so the next surface is seen coming; `edge` and `edge2` move there at `CUT_SPEED` a second, never in one
// frame, and the pair changes only once the camera is past the eased boundary. A world's material holds only the two surfaces of the pair on
// show (`blendSurfaces`: this run's `a` before `edge`, the next run's `b` after it, blended per pixel over `BLEND` units
// by the pixel's distance along the flight): when the camera has passed the boundary the kit asks the world to wire the next
// pair (`ctx.world.fillWire.colour(a, b)` then `ctx.land.applyWorld()`), and one run ahead it has warmed that pair's
// material on the land (`warmWorld`, compiled on a scratch scene), so the change only takes it.
//
// A world's wiring (its `build`): `ctx.world.fillWire = { colour(a, b) -> hook }` (the world makes each pair's hook through
// `hookFor`) and `ctx.world.colour = colour(first pair)`. A world's vertex hook or JS follows the run through
// `ctx.fill.uniforms()` and `ctx.fill.surface`.
//
// Cost: one instanced draw per piece kind; every pool is sized at build (`SLOTS` cells, one matrix each); an update
// allocates nothing. `?vg-debug=fill:off` builds nothing (the proof the kit is neutral), `piece:<name>` places that one
// kind, `<world>:<surface>` shows that one surface (the world reads the word).
//
// A life module's `build(ctx, seed, kit)` only makes objects under `kit.root`: it may run on a scratch stage, so it sets no
// hook and touches no live object. A life with `extras: true` draws only with the world effects on: a build made with them off
// does not build it, and when they come on the kit builds it with `kit.root` a scratch group, compiles that on a scratch scene
// and moves its objects into the root and attaches it when the compile settles (like a late extras kind). Hooks are set in `attach(ctx, kit)` (live context, after the world's build) or in
// `update(ctx, frame, kit)`, and undone in `dispose(ctx)`. The kit frees every geometry, material and mesh under
// `kit.root`; a life frees none. `kit.view` is a read-only view of the placed window (`names`, `kind`, `cell`, `at`
// as x, y, z, spin, scale per slot, `slots`): a life reads where the pieces are (vents, gates).

import {
  CELL, BLEND, BAR_Z, densityOf, fillCell, fillOf, pieceNames, runAt, surfaceNames,
} from './fill.js';
import { askedWord } from './looks.js';

/** The cells the pools hold. */
export const SLOTS = 16;
/** The default window of cells along the flight: how far ahead (toward -z) and behind the camera (units). */
export const WINDOW = Object.freeze({ ahead: 384, behind: 96 });
/** The updates a taken world keeps its scratch twin's resources (worlds/index.js frees them after this many). The next pair's
 * warm starts after them, never in them. */
export const LINGER_FRAMES = 3;
/** How far in front of the camera an early-ended run's boundary is placed (units). */
export const CUT_AHEAD = 160;
/** How fast an early end moves the boundary to its new place (units a second): a cut eases `edge` there instead of jumping,
 * so a pixel at a fixed world z never changes surface in one frame. The run on show is the one the eased boundary is in, so the
 * pair changes only after the camera is past it. */
export const CUT_SPEED = 80;

const ZEROS = Object.freeze([]);
const HOOKS_KEPT = 6;
const SENTINEL = 0x7fffffff;

/** Whether the address switches the fill off. */
const switchedOff = () => /(^|[,=])fill:off(,|&|$)/.test(new URLSearchParams(globalThis.location?.search ?? '').get('vg-debug') ?? '');

/** The colour of the pair `pair` ({ a, b }: indices into the spec's surfaces, constants of the graph): surface `a` before the
 * run's end `edge` (`ctx.fill.uniforms()`), `b` after it, blended per pixel over `BLEND` units by the pixel's distance along
 * the flight, `abs(uvw.zc)` (so `uvw.zc` is the world z of the pixel). Each surface is in the graph once and is evaluated
 * only where it shows. Two equal indices are the one surface. */
export function blendSurfaces(ctx, spec, pair, uvw) {
  const fns = Object.values(spec.surfaces ?? {});
  const A = fns[pair.a];
  const B = fns[pair.b];
  if (pair.a === pair.b) return A(ctx, uvw);
  const { S } = ctx;
  const { edge } = ctx.fill.uniforms();
  const k = S.smoothstep(edge.sub(BLEND / 2), edge.add(BLEND / 2), S.abs(uvw.zc));
  return S.Fn(() => {
    const out = S.vec3(0).toVar();
    S.If(k.lessThan(1), () => { out.assign(A(ctx, uvw)); });
    S.If(k.greaterThan(0), () => { out.assign(S.mix(out, B(ctx, uvw), k)); });
    return out;
  })();
}

export function createFillKit(ctx) {
  const tmp = {
    kind: '', z: 0, x: 0, y: 0, rot: 0, scale: 1,
  };
  const surface = {
    a: 0, b: 0, c: 0, mix: 0, edge: 1e12, edge2: 1e12,
  };
  const run = { a: 0, b: 0, end: 0 };
  const pair = { a: 0, b: 0 };
  const hooks = new Map();
  let tsl = null;
  let live = null;
  // the pair warmed on the land (its key, `a * 256 + b`; -1: none) and the compile of it in flight (null: none)
  let warmKey = -1;
  let warmPromise = null;

  /** The surface a forced word names, as an index (-1: none), and whether the schedule runs. */
  const forcedOf = (spec, world) => {
    const asked = askedWord(globalThis.location?.search, `${world}:`, surfaceNames(world));
    if (asked === null || asked === spec.scheduleWord) return -1;
    return surfaceNames(world).indexOf(asked);
  };

  /** One build of a world's fill: the pools, the slots of the window, the life modules. */
  function make(c, module, seed, wfxOff = false) {
    const spec = module?.fill;
    if (!spec || switchedOff()) return null;
    const { T } = c;
    const world = module.name;
    const forced = askedWord(globalThis.location?.search, 'piece:', pieceNames(world));
    const rec = {
      module,
      world,
      seed,
      spec,
      forced,
      surfaceForced: forcedOf(spec, world),
      root: T ? new T.Group() : null,
      shown: false,
      meshes: [],
      names: [],
      specs: [],
      held: [],
      own: new Set(),
      lives: [],
      // the lives flagged `extras` of a build made with the effects off: built with the late extras kinds
      late: [],
      kit: null,
      taken: false,
      freed: false,
      win: spec.window ?? WINDOW,
      // the window: the cell each slot holds, its kind (an index into `meshes`, -1 none) and its place
      cell: new Int32Array(SLOTS).fill(SENTINEL),
      kind: new Int8Array(SLOTS).fill(-1),
      at: new Float32Array(SLOTS * 5),
      lo: SENTINEL,
      hi: 0,
      dens: -1,
      wfx: true,
      wfxSet: false,
      c,
      // the extras kinds (`extras: true`) are built with the rest unless the build is made with the effects off; they are
      // then built later, on a scratch scene that compiles first (`warm`), once the effects are on
      extrasBuilt: false,
      updates: 0,
      hasExtras: false,
      arrived: false,
      warm: null,
      frames: 0,
      // the section each block of the schedule was made under, fixed when the block is first read
      secBlock: new Int32Array(8).fill(SENTINEL),
      secValue: new Int32Array(8),
      sectionNow: 0,
      secOf: null,
      // the schedule: where the visit began, the skip a cut added, the run on show and its time
      d0: Number.NaN,
      skip: 0,
      skipShown: 0,
      reached: -1e12,
      fa: -1,
      fb: -1,
      fc: -1,
      fe: 0,
      fe2: 0,
      off: new Float32Array(SLOTS),
      runEnd: -1,
      runTime: 0,
      cap: 20,
      cut: false,
      section: -1,
      pa: -1,
      pb: -1,
      pe: 1e12,
      na: -1,
      nb: -1,
      nEnd: 1e12,
    };
    if (rec.root) rec.root.name = 'fill';
    rec.secOf = (b) => {
      const i = b & 7;
      if (rec.secBlock[i] !== b) {
        rec.secBlock[i] = b;
        rec.secValue[i] = rec.sectionNow;
      }
      return rec.secValue[i];
    };
    for (const name of T ? pieceNames(world) : ZEROS) {
      const p = spec.pieces[name];
      if (forced ? name !== forced : p.debugOnly === true) continue;
      rec.names.push(name);
      rec.specs.push(p);
      if (p.extras === true && wfxOff) {
        rec.meshes.push(null);
        continue;
      }
      const mesh = meshOf(c, T, name, p);
      rec.root.add(mesh);
      rec.meshes.push(mesh);
    }
    for (const sp of rec.specs) if (sp.extras === true) rec.hasExtras = true;
    rec.kit = {
      root: rec.root,
      held: rec.held,
      view: {
        names: rec.names, kind: rec.kind, cell: rec.cell, at: rec.at, slots: SLOTS, lo: SENTINEL, hi: 0,
      },
    };
    for (const make1 of spec.life ?? ZEROS) {
      const life = typeof make1 === 'function' ? make1() : make1;
      if (life.extras === true && wfxOff) {
        rec.late.push(life);
        rec.hasExtras = true;
        continue;
      }
      life.build?.(c, seed, rec.kit);
      rec.lives.push(life);
    }
    rec.extrasBuilt = !(rec.hasExtras && wfxOff);
    // a life's instanced meshes spread past their base geometry's bounds: none is culled by them
    rec.root?.traverse((o) => { if (o.isInstancedMesh) o.frustumCulled = false; });
    // the first run of the visit, for the world's build to wire
    runAt(seed, world, 0, rec.secOf, run);
    rec.pa = rec.surfaceForced >= 0 ? rec.surfaceForced : run.a;
    rec.pb = rec.surfaceForced >= 0 ? rec.surfaceForced : run.b;
    // a fill with nothing to draw (no kind in play, no life) puts nothing in the scene
    rec.shown = rec.names.length > 0 || rec.lives.length > 0 || rec.late.length > 0;
    return rec;
  }

  /** One piece kind's instanced mesh: empty (`count` 0, never hidden by `visible`: a compile skips hidden objects) and never
   * culled (its instances spread past the geometry's bounds). */
  function meshOf(c, T, name, p) {
    const mesh = new T.InstancedMesh(p.geometry(T), p.material(c), SLOTS);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.name = `fill-${name}`;
    return mesh;
  }

  /** Build the extras kinds and the extras lives of a build made with the effects off, once they are on: on a scratch scene,
   * compiled there, and taken into the root when the compile settles (a few frames on), so no drawn frame compiles. A late life
   * builds under a scratch root (`kit.root`) and is attached once its objects are in the live root. */
  function buildExtras(rec) {
    const { T } = rec.c;
    const made = [];
    for (let k = 0; k < rec.specs.length; k++) {
      if (rec.specs[k].extras === true && !rec.meshes[k]) made.push([k, meshOf(rec.c, T, rec.names[k], rec.specs[k])]);
    }
    const lives = rec.late.splice(0);
    rec.extrasBuilt = true;
    const stash = new T.Group();
    const lateKit = { ...rec.kit, root: stash };
    for (const life of lives) life.build?.(rec.c, rec.seed, lateKit);
    stash.traverse((o) => { if (o.isInstancedMesh) o.frustumCulled = false; });
    const take = () => {
      for (const [k, mesh] of made) {
        rec.root.add(mesh);
        rec.meshes[k] = mesh;
      }
      for (const child of stash.children.slice()) rec.root.add(child);
      for (const life of lives) {
        rec.lives.push(life);
        life.attach?.(ctx, rec.kit);
      }
    };
    if (!ctx.gpu?.compile || !ctx.camera) {
      take();
      return;
    }
    const scene = new T.Scene();
    for (const [, mesh] of made) scene.add(mesh);
    scene.add(stash);
    const warm = { made, scene, done: false };
    rec.warm = warm;
    const done = () => {
      warm.done = true;
      if (rec.freed) {
        const left = [];
        for (const [, mesh] of made) left.push(mesh.geometry, mesh.material, mesh);
        stash.traverse((o) => { if (o !== stash) left.push(o.geometry, o.material, o); });
        for (const life of lives) life.dispose?.(rec.c);
        for (const r of left) if (r && !live?.own.has(r)) r.dispose?.();
        return;
      }
      take();
      rec.own = ownOf(rec);
      rec.arrived = true;
    };
    warm.promise = Promise.resolve(ctx.gpu.compile(scene, ctx.camera)).then(done, done);
  }

  /** The geometries, materials and meshes under a build's root, whoever made them. */
  function collect(rec, into) {
    if (!rec.root) return;
    rec.root.traverse((o) => {
      if (o === rec.root) return;
      for (const r of [o.geometry, o.material, o]) if (r && typeof r.dispose === 'function' && !into.includes(r)) into.push(r);
    });
  }

  /** The set of resources under a build's root. */
  function ownOf(rec) {
    const list = [];
    collect(rec, list);
    return new Set(list);
  }

  /** Free a build: its lives, then every resource under its root. Returns the resources not freed (`defer`), else frees them.
   * What the live build also holds (a lane that returned one cached geometry or material) is never in the list. */
  function dispose(rec, c, defer) {
    if (rec.freed) return ZEROS;
    rec.freed = true;
    for (const life of rec.lives) life.dispose?.(c);
    const held = rec.held.slice();
    collect(rec, held);
    rec.root?.parent?.remove(rec.root);
    const mine = rec === live ? held : held.filter((r) => !live?.own.has(r));
    if (defer) return mine;
    for (const r of mine) r.dispose?.();
    return ZEROS;
  }

  /** The instance matrices of the cells in the window (a turn about the vertical axis, one scale). */
  function writeMatrices(rec) {
    for (let k = 0; k < rec.meshes.length; k++) {
      const mesh = rec.meshes[k];
      if (!mesh) continue;
      const m = mesh.instanceMatrix.array;
      const hidden = rec.specs[k].extras === true && !rec.wfx;
      let n = 0;
      for (let s = 0; s < SLOTS && !hidden; s++) {
        const c = rec.cell[s];
        if (rec.kind[s] !== k || c < rec.lo || c > rec.hi) continue;
        const o = s * 5;
        const cs = Math.cos(rec.at[o + 3]) * rec.at[o + 4];
        const sn = Math.sin(rec.at[o + 3]) * rec.at[o + 4];
        const j = n * 16;
        m[j] = cs; m[j + 1] = 0; m[j + 2] = -sn; m[j + 3] = 0;
        m[j + 4] = 0; m[j + 5] = rec.at[o + 4]; m[j + 6] = 0; m[j + 7] = 0;
        m[j + 8] = sn; m[j + 9] = 0; m[j + 10] = cs; m[j + 11] = 0;
        m[j + 12] = rec.at[o]; m[j + 13] = rec.at[o + 1]; m[j + 14] = rec.at[o + 2]; m[j + 15] = 1;
        n++;
      }
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /** The window of pieces round the camera for this frame: a cell is placed once, when it comes into the window. */
  function placeWindow(rec, frame) {
    const cam = frame.cam;
    rec.sectionNow = frame.director?.sections ?? 0;
    if (!cam) return;
    const wfx = frame.wfx !== false && frame.budget?.wfx !== false;
    let dirty = wfx !== rec.wfx || rec.arrived === true;
    rec.arrived = false;
    rec.wfx = wfx;
    if (rec === live) rec.updates++;
    // after the lingering frames, like the next pair's warm
    if (wfx && !rec.extrasBuilt && rec.updates > LINGER_FRAMES + 1) buildExtras(rec);
    // the music's density, followed with a short lag (a still takes it as it is)
    let want = densityOf(frame.u?.loud, frame.director?.groove?.energy);
    if (rec.forced) want = Math.max(want, 0.7);
    const dt = frame.dt ?? 0;
    rec.dens = rec.dens < 0 ? want : rec.dens + (want - rec.dens) * (1 - Math.exp(-dt / 2));
    const lo = Math.floor((cam.z - rec.win.ahead) / CELL);
    const hi = Math.min(Math.floor((cam.z + rec.win.behind) / CELL), lo + SLOTS - 1);
    const seam = ctx.terrain;
    const base = cam.y - (seam?.roamY ?? 0);
    dirty = dirty || lo !== rec.lo || hi !== rec.hi;
    rec.lo = lo;
    rec.hi = hi;
    rec.kit.view.lo = lo;
    rec.kit.view.hi = hi;
    for (let c = lo; c <= hi; c++) {
      const s = ((c % SLOTS) + SLOTS) % SLOTS;
      if (rec.cell[s] === c) continue;
      rec.cell[s] = c;
      rec.kind[s] = -1;
      dirty = true;
      if (!fillCell(tmp, rec.seed, rec.world, c, rec.dens, rec.forced)) continue;
      const k = rec.names.indexOf(tmp.kind);
      if (k < 0) continue;
      const x = (seam?.flightX ? seam.flightX(tmp.z) : 0) + tmp.x;
      const anchor = rec.specs[k].anchor;
      let y;
      if (anchor === 'floor') y = (seam?.floorAt ? seam.floorAt(x, tmp.z) : seam?.height ? seam.height(x, tmp.z) : 0) + tmp.y;
      else if (anchor === 'line') y = base - (seam?.flightY ? seam.flightY(cam.z) - seam.flightY(tmp.z) : 0) + tmp.y;
      else y = base + tmp.y;
      rec.kind[s] = k;
      rec.off[s] = tmp.y;
      const o = s * 5;
      rec.at[o] = x;
      rec.at[o + 1] = y;
      rec.at[o + 2] = tmp.z;
      rec.at[o + 3] = tmp.rot;
      rec.at[o + 4] = tmp.scale;
    }
    // the surfaces on show changed (a pair or an edge moved): the floor under a placed piece changed with them
    if (surface.a !== rec.fa || surface.b !== rec.fb || surface.c !== rec.fc || surface.edge !== rec.fe || surface.edge2 !== rec.fe2) {
      rec.fa = surface.a;
      rec.fb = surface.b;
      rec.fc = surface.c;
      rec.fe = surface.edge;
      rec.fe2 = surface.edge2;
      for (let s = 0; s < SLOTS && seam?.floorAt; s++) {
        const k = rec.kind[s];
        if (k < 0 || rec.specs[k].anchor !== 'floor' || rec.cell[s] < lo || rec.cell[s] > hi) continue;
        const o = s * 5;
        rec.at[o + 1] = seam.floorAt(rec.at[o], rec.at[o + 2]) + rec.off[s];
        dirty = true;
      }
    }
    if (dirty) writeMatrices(rec);
  }

  /** Make the pair's material on the land ahead of the run that needs it (a scratch scene compiles it while the world
   * draws), so the swap at the boundary only takes it. The land holds one warmed set: this waits while the runtime has a
   * world made ahead (its set), and is called every frame until the pair's set is on the land. */
  function warmPair(a, b) {
    const wire = ctx.world?.fillWire;
    const key = a * 256 + b;
    if (!wire || warmPromise || key === warmKey || a === b || !ctx.land?.warmWorld || !ctx.gpu?.compile || kitApi.busy?.()) return;
    warmKey = key;
    const scene = new ctx.T.Scene();
    const meshes = ctx.land.warmWorld({ vertex: ctx.world.vertex, colour: wire.colour(a, b), post: ctx.world.post }, null);
    for (const mesh of meshes) scene.add(mesh);
    const done = () => { warmPromise = null; };
    warmPromise = Promise.resolve(ctx.gpu.compile(scene, ctx.camera)).then(done, done);
  }

  /** The surface schedule for this frame: the run on show, its end, an early end at a section change or after the
   * time cap, the pair's change. */
  function schedule(rec, frame) {
    const cam = frame.cam;
    if (!cam || !rec.spec.surfaces) return;
    const names = surfaceNames(rec.world);
    if (rec.surfaceForced >= 0) {
      surface.a = rec.surfaceForced;
      surface.b = rec.surfaceForced;
      surface.c = rec.surfaceForced;
      surface.mix = 0;
      surface.edge = 1e12;
      surface.edge2 = 1e12;
    } else {
      const d = Math.abs(cam.z);
      const section = frame.director?.sections ?? 0;
      if (rec.d0 !== rec.d0) {
        rec.d0 = d;
        rec.section = section;
      }
      // the schedule's own distance (where the cut sends it) and the one the eased boundary has reached: the run on show is
      // the one the camera is in by the latter, once it is past the blend of the boundary
      const u = d - rec.d0 + rec.skip;
      // the run on show never steps back (a rewind replays the camera backwards: the far sea keeps its surfaces)
      rec.reached = Math.max(rec.reached, d - rec.d0 + rec.skipShown);
      runAt(rec.seed, rec.world, rec.reached - BLEND / 2, rec.secOf, run);
      if (run.end !== rec.runEnd) {
        rec.runEnd = run.end;
        rec.runTime = 0;
        rec.cut = false;
        // 14 to 24 s, seeded by the run
        rec.cap = 14 + 10 * (((Math.imul(Math.floor(run.end) | 0, 0x9e3779b1) ^ rec.seed * 4096) >>> 0) / 4294967296);
        const next = runAt(rec.seed, rec.world, run.end + 1, rec.secOf, tmpRun);
        rec.na = next.a;
        rec.nb = next.b;
        rec.nEnd = next.end;
      } else {
        rec.runTime += frame.dt ?? 0;
      }
      if (!rec.cut && (section !== rec.section || rec.runTime > rec.cap)) {
        rec.cut = true;
        const want = run.end - u - CUT_AHEAD;
        if (want > 0) rec.skip += want;
      }
      rec.section = section;
      const gap = rec.skip - rec.skipShown;
      if (gap > 0) {
        const step = CUT_SPEED * Math.min(frame.dt ?? 0, 0.25);
        rec.skipShown = gap <= step ? rec.skip : rec.skipShown + step;
      }
      surface.a = run.a;
      surface.b = run.b;
      surface.c = rec.nb;
      const edge = run.end - rec.skipShown + rec.d0;
      surface.edge = edge;
      surface.edge2 = rec.nEnd - rec.skipShown + rec.d0;
      const m = Math.min(Math.max((d - (edge - BLEND / 2)) / BLEND, 0), 1);
      surface.mix = surface.a === surface.b ? 0 : m * m * (3 - 2 * m);
    }
    if (tsl) {
      tsl.a.value = surface.a;
      tsl.b.value = surface.b;
      tsl.c.value = surface.c;
      tsl.edge.value = surface.edge;
      tsl.edge2.value = surface.edge2;
    }
    // the pair on show is the wired one: its boundary follows the run (a swap that waits keeps the last one it took)
    if (surface.a === rec.pa && surface.b === rec.pb) rec.pe = surface.edge;
    if (surface.a !== rec.pa || surface.b !== rec.pb) {
      const wire = ctx.world?.fillWire;
      const wired = wire && names.length;
      if (wired && rec.pa >= 0 && (kitApi.busy?.() || (warmPromise && warmKey !== surface.a * 256 + surface.b))) {
        // the land's warmed set is not the pair's to take (the world made ahead's, or another pair's still compiling: a rewire
        // would free it under its compile): the swap waits, the pair on show keeps its boundary (past it that pair shows its
        // second surface, the run on show). The set of this very pair is taken even while it compiles.
        if (tsl) tsl.edge.value = rec.pe;
      } else {
        rec.pa = surface.a;
        rec.pb = surface.b;
        rec.pe = surface.edge;
        if (wired) {
          ctx.world.colour = wire.colour(surface.a, surface.b);
          ctx.land?.applyWorld?.();
          // the swap took the warmed set or freed it
          warmKey = -1;
        }
      }
    }
    // the next run's pair on the land (tried every frame until it lands), at a quiet point: never over the first frames of the
    // world (its own compiles and the lingering twin's are still settling), and not before half a bar of flight, unless the
    // run is already cut short (its boundary is then close)
    rec.frames++;
    const quiet = rec.frames > LINGER_FRAMES + 1 && (rec.cut || Math.abs(cam.z) - rec.d0 >= BAR_Z / 2);
    if (quiet && rec.na >= 0 && ctx.world?.fillWire) warmPair(rec.na, rec.nb);
  }
  const tmpRun = { a: 0, b: 0, end: 0 };

  const kitApi = {
    get live() { return live; },
    surface,
    /** Whether a pair is warmed (or warming) on the land. */
    get warmed() { return warmKey >= 0; },

    /** The compile of the pair warmed on the land while it runs (null: none): the runtime frees the land's set after it. */
    get warmDone() { return warmPromise; },

    /** The runtime released the land's warmed set: the pair is warmed again. */
    warmLost() { warmKey = -1; },

    /** Whether the runtime has a world made ahead (the land's warmed set is then not ours to use); set by the runtime. */
    busy: null,

    uniforms() {
      if (!tsl && ctx.S) {
        const { uniform } = ctx.S;
        tsl = {
          edge: uniform(1e12), a: uniform(0), b: uniform(0), c: uniform(0), edge2: uniform(1e12),
        };
      }
      return tsl;
    },

    initialPair(world, seed) {
      const spec = fillOf(world);
      const forced = spec ? forcedOf(spec, world) : -1;
      if (forced >= 0) {
        pair.a = forced;
        pair.b = forced;
        return pair;
      }
      runAt(seed, world, 0, secZeroOf, run);
      pair.a = run.a;
      pair.b = run.b;
      return pair;
    },

    hookFor(key, build) {
      let hook = hooks.get(key);
      if (hook) {
        hooks.delete(key);
      } else {
        hook = build();
        if (hooks.size >= HOOKS_KEPT) hooks.delete(hooks.keys().next().value);
      }
      hooks.set(key, hook);
      return hook;
    },

    prepare(module, seed, frame, stage) {
      const rec = make(stage, module, seed, frame ? (frame.wfx === false || frame.budget?.wfx === false) : false);
      if (!rec) return null;
      if (rec.shown) stage.scene.add(rec.root);
      // the window of the world's first frame is placed now, so the compile sees the pieces it will draw
      if (frame) placeWindow(rec, frame);
      rec.own = ownOf(rec);
      return {
        module,
        seed,
        root: rec.root,
        rec,
        // what the build holds, for the caller to free late; a build the live scene took frees nothing
        release() {
          if (rec.taken) return ZEROS;
          return dispose(rec, stage, true);
        },
      };
    },

    build(module, seed, prepared = null) {
      kitApi.free();
      if (!module?.fill) return;
      const p = prepared;
      if (p && !p.rec.taken && !p.rec.freed && p.module === module && p.seed === seed) {
        p.rec.taken = true;
        // the window made ahead was placed for the old world's camera and flight line: the first live frame places it again
        // (so it is the picture a fresh build gives)
        p.rec.cell.fill(SENTINEL);
        p.rec.lo = SENTINEL;
        p.rec.dens = -1;
        if (p.rec.shown) {
          p.root.parent?.remove(p.root);
          ctx.scene.add(p.root);
        }
        live = p.rec;
      } else {
        live = make(ctx, module, seed);
        if (live?.shown) ctx.scene.add(live.root);
      }
      if (live) live.own = ownOf(live);
    },

    attach() {
      const rec = live;
      if (!rec) return;
      for (const life of rec.lives) life.attach?.(ctx, rec.kit);
    },

    update(frame) {
      const rec = live;
      if (!rec) return;
      rec.sectionNow = frame.director?.sections ?? 0;
      // the schedule first: a piece is placed on the floor of the surfaces on show this frame
      schedule(rec, frame);
      placeWindow(rec, frame);
      for (let i = 0; i < rec.lives.length; i++) rec.lives[i].update?.(ctx, frame, rec.kit);
    },

    /** Free the live fill. */
    free() {
      // the pair's set on the land goes with the world it was for (after its compile, never under it): the next world's
      // wiring would otherwise free it as a set that does not match
      if (warmKey >= 0) {
        ctx.land?.releaseWorld?.(warmPromise ?? undefined);
        warmKey = -1;
      }
      const rec = live;
      if (!rec) return;
      live = null;
      surface.a = 0;
      surface.b = 0;
      surface.c = 0;
      surface.mix = 0;
      surface.edge = 1e12;
      surface.edge2 = 1e12;
      dispose(rec, ctx, false);
    },
  };

  // the section an initial pair is made under: 0 for every block
  const secZeroOf = () => 0;

  return kitApi;
}
