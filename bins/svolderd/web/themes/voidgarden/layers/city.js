/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The city at night, an ingredient of three worlds: towers on the river's banks on the ground (mirrored in the
// water), the same towers in the mirror world (its fold hangs them from the sky too) and towers standing up through
// the sea of cloud. The plan is layers/city-plan.js, the shading tsl/city.js. It shows in a share of the visits
// (`CITY_SHARE`); `?vg-debug=city:on|off|downtown|avenue|spires` holds it. On land each tower's
// foot fades to dark, shades the ground where it meets it and throws its windows' light there. No tower stands where a
// beacon does (`ctx.beacons`).
//
// Nothing is made until a visit has a city and the scene has been drawn once. The meshes (one a form; on land their
// reflections, over cloud the foot light) are compiled beside the frame before they join the scene: with the world made
// ahead (`prepare`), where they are whole when it is taken, else late, and then the towers rise into sight. The land
// and the mirror share them. A still is whole at once. The towers of a cell are placed once, as the flight reaches it,
// and follow the land's drift in height; the meshes are written when the cell under the camera changes and while a
// drift eases. The budget's `wfx` sheds the whole city; `water` under 1 sheds the reflection.
//
// `ctx.city` says whether the visit has a city: `true` from its `build` to the next one, absent otherwise (a visit
// over land with too few towers near the path has none: city-plan.js `settleCity`; nor has one whose towers are
// hidden). Other layers read it.
// `ctx.cityGap(x, z)` is how far that place is from the nearest tower's walls (`Infinity` without one near), for what
// rises between them; `ctx.cityAhead(z)` says that it will be asked as far on as `z`.
//
//   cityLayer(ctx, { asked })   the layer factory; `state` `{ on, layout, towers, ready, cell, reflecting, built }`,
//                               `prepare(kind, seed)` (`kind` null lets go), `waiting()`; `towers()` and `music()`
//                               are what stands and what the music lights

import { ASKED } from '../debug.js';
import {
  AHEAD, APRON, BURIED, CELL, DRY, FORMS, SKY_DEEP, apronOf, baseOf, createCityMusic, footOf, holdsOne, overWater, pickCity,
  NEAR_CELLS, TOWERS_MIN, layoutsOf, nearOf, settleCity, towersOf,
} from './city-plan.js';
import { apronGeometry, createCityMaterials, createCityUniforms, formGeometry } from '../tsl/city.js';
import { letIn } from '../proto/mix.js';
import { seaLevel } from '../worlds/sky.js';
import { frameLevel } from './marks.js';
import { ease } from '../num.js';

/** Towers one form can hold at once (in a visit that folds, its city being denser), the rise into sight (seconds), how fast a tower follows the drift (1/seconds). */
const PER = 96;
/** Towers at once whose feet throw light on the ground. */
const APRONS = 192;
const PER_FOLD = 240;
const RISE_S = 1.6;
const DRIFT_RATE = 1.5;
/** How many towers a frame take the ground's new lie when the land has drifted: each reads some fifty heights. */
const SETTLED = 10;
/** How many cells a frame are made ahead for who looks further on than the city stands. */
const MADE_AHEAD = 2;
/** The cells to either side of a place that `ctx.cityGap` looks through. */
const GAP_CELLS = 2;
const NONE = Object.freeze([]);
// a visit whose ground folds has a class of its own: its towers' material bends with the land
const classOf = (kind, folds = false) => (kind === 'sky' ? 'sky' : folds ? 'fold' : 'land');

export const cityLayer = (ctx, { asked = ASKED?.city ?? null } = {}) => {
  const { T } = ctx;
  const object = new T.Group();
  const music = createCityMusic();
  let city = pickCity(0, 'ground', 'off');
  let made = null; // the meshes on show (or on their way)
  let ahead = null; // the meshes made for the world being prepared
  let early = null; // the towers of the ground being prepared: { seed, grand, terrain, n, lists, near }
  let uni = null;
  let still = false;
  let cell = null;
  let rise = 0;
  let morph = 0;
  let drifting = false;
  let unsettled = []; // the towers whose ground the land's last drift moved, not looked at yet
  let shed = false;
  const cells = new Map();
  const beyond = new Map(); // cells further on than the city stands, for who looks that far: `ci -> { list, drift }`
  let wanted = -1; // the last of them that is made ahead
  const dummy = new T.Object3D();
  const heard = {
    events: NONE, level: 0, silent: true, bass: 0, section: '',
  };
  const state = {
    on: false, layout: '', towers: 0, ready: false, cell: null, reflecting: false, built: 0,
  };

  const env = {
    kind: 'ground',
    heightAt: (x, z, oct = 3) => ctx.land.mirror.height(x, z, oct),
    riverX: (z) => ctx.land.mirror.riverX(z),
    riverS: (z) => ctx.land.mirror.riverS(z),
    flightX: (z) => (ctx.terrain?.flightX ?? ctx.terrain?.riverX ?? (() => 0))(z),
    // the lower of the plain cloud sea and the world's floor (a canyon's walls may not have arrived yet)
    seaAt: (x, z) => Math.min(seaLevel(ctx.terrain?.height(x, z, 3) ?? 0, 0.3), ctx.terrain?.floorAt?.(x, z) ?? Infinity),
  };

  function free(rec) {
    for (const m of rec.group.children) m.dispose?.();
    for (const g of rec.geometries) g.dispose();
    for (const m of rec.materials) m.dispose();
  }

  /** Let go of a build: freed at once, or when its running compile settles (it would upload the geometries again). */
  function drop(rec) {
    if (!rec) return;
    rec.dropped = true;
    object.remove(rec.group);
    if (!rec.compiling) free(rec);
    if (rec === made) {
      made = null;
      state.ready = false;
    }
    if (rec === ahead) ahead = null;
  }

  /** A geometry of `base`'s with its own instance tables. */
  function instanced(base, per) {
    const dim = new T.InstancedBufferAttribute(new Float32Array(per * 4), 4);
    const info = new T.InstancedBufferAttribute(new Float32Array(per * 4), 4);
    base.setAttribute('aDim', dim);
    base.setAttribute('aInfo', info);
    return { dim, info };
  }

  function mesh(geometry, material, order, per) {
    const m = new T.InstancedMesh(geometry, material, per);
    m.frustumCulled = false;
    m.renderOrder = order;
    m.count = 0;
    return m;
  }

  function join(rec) {
    object.add(rec.group);
    state.ready = true;
  }

  /** The meshes of a class of world, their compile started. */
  function make(cls) {
    uni ??= createCityUniforms(ctx);
    const sky = cls === 'sky';
    const per = cls === 'fold' ? PER_FOLD : PER;
    const materials = createCityMaterials(ctx, uni, sky ? 'sky' : 'ground', !sky, cls === 'fold' ? ctx.fold.nodes() : null);
    const group = new T.Group();
    const geometries = [];
    const forms = FORMS.map((name) => {
      const geometry = formGeometry(T, name);
      geometries.push(geometry);
      const tables = instanced(geometry, per);
      const main = mesh(geometry, materials.tower, 0, per);
      group.add(main);
      // the reflections stay visible (a hidden mesh is not compiled) and are shed by their count
      const mirror = sky ? null : mesh(geometry, materials.reflection, 20, per);
      if (mirror) group.add(mirror);
      // a folding city's towers stand on streets that light their feet: no light of its own round a foot
      let ground = null;
      if (cls === 'land') geometry.setAttribute('aGround', ground = new T.InstancedBufferAttribute(new Float32Array(per), 1));
      return { main, mirror, ...tables, ground, n: 0, wet: 0 };
    });
    let apron = null;
    if (materials.apron) {
      const geometry = apronGeometry(T);
      geometries.push(geometry);
      const tables = instanced(geometry, APRONS);
      // one buffer for all the rings' heights, four to an attribute
      const size = APRON.pads.length * APRON.round.length;
      const heights = new T.InstancedInterleavedBuffer(new Float32Array(APRONS * size), size);
      for (let i = 0; i * 4 < size; i++) geometry.setAttribute(`aH${i}`, new T.InterleavedBufferAttribute(heights, 4, i * 4));
      apron = { main: mesh(geometry, materials.apron, 18, APRONS), ...tables, heights };
      group.add(apron.main);
    }
    let glow = null;
    if (sky) {
      const flat = new T.PlaneGeometry(1, 1);
      flat.rotateX(-Math.PI / 2);
      geometries.push(flat);
      glow = { main: mesh(flat, materials.glow, 19, per), ...instanced(flat, per) };
      group.add(glow.main);
    }
    const rec = {
      cls, per, group, forms, apron, glow, geometries, ready: false, compiling: false, dropped: false,
      materials: [materials.tower, materials.reflection, materials.apron, materials.glow].filter(Boolean),
    };
    state.built++;
    const done = () => {
      rec.compiling = false;
      rec.ready = true;
      if (rec.dropped) free(rec);
      else if (rec === made) join(rec);
    };
    if (still || !ctx.gpu?.compile) {
      rec.ready = true;
      return rec;
    }
    rec.compiling = true;
    // in the scene it will stand in: a small instanced mesh (the rings round the feet) has a shader of its own per object and scene
    let was = true;
    ctx.gpu.compile(ctx.scene, ctx.camera, (on) => {
      if (on) {
        was = object.visible;
        object.visible = true;
        object.add(group);
      } else {
        object.visible = was;
        object.remove(group);
      }
    }).then(done, done);
    return rec;
  }

  /** Make `rec` the build on show. */
  function show(rec) {
    made = rec;
    cell = null;
    if (rec.ready || still) join(rec);
  }

  /** Whether a beacon stands where `t` would: looked at once, when the beacons are placed. */
  function taken(t) {
    const members = ctx.beacons?.members;
    if (!members?.length) return false;
    t.taken ??= holdsOne(t, members);
    return t.taken;
  }

  /** The height and base a tower takes on the land as it lies now: under water it goes down wholly. */
  function settle(t) {
    const g = footOf(env, t);
    t.toBase = baseOf(g);
    t.toH = g.lo < DRY ? 0 : t.above + g.hi - t.toBase;
    t.ring = undefined; // the ground round it moved too
    t.wet = undefined;
  }

  /** Ease the standing towers to their places; whether any still moves. */
  function follow(k) {
    let moving = false;
    for (const list of cells.values()) {
      for (const t of list) {
        if (t.toH === undefined) continue;
        t.base += (t.toBase - t.base) * k;
        t.h += (t.toH - t.h) * k;
        if (Math.abs(t.toBase - t.base) + Math.abs(t.toH - t.h) > 0.02) moving = true;
        else {
          t.base = t.toBase;
          t.h = t.toH;
          t.toH = undefined;
        }
      }
    }
    return moving;
  }

  /** The towers of a cell the city does not stand on, on the land as it lay when they were first asked for (it drifts on until the
   * flight is there). */
  function furtherOn(ci) {
    let far = beyond.get(ci);
    if (!far) beyond.set(ci, far = { list: towersOf(city, ci, env), drift: ctx.land.mirror.morph?.key ?? 0 });
    return far.list;
  }

  /** The towers of a cell the city has just come to, on the land as it lies now. */
  function arrive(ci) {
    const far = beyond.get(ci);
    beyond.delete(ci);
    if (far?.drift !== (ctx.land.mirror.morph?.key ?? 0)) return towersOf(city, ci, env);
    for (const t of far.list) t.taken = undefined; // (the beacons may have been placed since)
    return far.list;
  }

  /** Make the next cells of those someone looks at further on than the city stands. */
  function makeAhead(first) {
    let left = MADE_AHEAD;
    for (let ci = first + AHEAD; ci <= wanted && left > 0; ci++) {
      if (beyond.has(ci)) continue;
      furtherOn(ci);
      left--;
    }
  }

  /** Write the meshes from the cells round the camera's. */
  function write(first) {
    for (const key of cells.keys()) if (key < first || key >= first + AHEAD) cells.delete(key);
    for (const key of beyond.keys()) if (key < first) beyond.delete(key);
    for (const f of made.forms) f.n = 0;
    const sky = made.cls === 'sky';
    let glows = 0;
    let towers = 0;
    let aprons = 0;
    // the towers by water come first, and they alone are reflected (a reflection is drawn at the water's
    // depth, so what the land hides of it is paid in full)
    const held = ctx.stand?.towers ?? null; // (towers a drawn land holds)
    for (let pass = 0; pass < (sky ? 1 : 2); pass++) {
      for (let ci = first; ci < (held ? first + 1 : first + AHEAD); ci++) {
        let list = held ?? cells.get(ci);
        if (!list) cells.set(ci, list = arrive(ci));
        for (const t of list) {
          if (!sky && (t.wet ??= overWater(t, env)) !== (pass === 0)) continue;
          const f = made.forms[t.form];
          if (f.n >= made.per || (!held && taken(t))) continue;
          dummy.position.set(t.x, t.base, t.z);
          dummy.rotation.set(0, t.turn, 0);
          dummy.scale.set(t.w, t.h, t.d);
          dummy.updateMatrix();
          f.main.setMatrixAt(f.n, dummy.matrix);
          if (f.mirror) {
            dummy.position.y = -t.base;
            dummy.scale.set(t.w, -t.h, t.d);
            dummy.updateMatrix();
            f.mirror.setMatrixAt(f.n, dummy.matrix);
          }
          put(f.dim.array, f.n, t.w, t.h, t.d, t.seed);
          // the level of the ground or cloud base, the style, the tower's axis
          put(f.info.array, f.n, sky ? t.base : t.base + BURIED, t.style, t.x, t.z);
          if (made.apron) {
            t.ring ??= apronOf(env, t);
            let ground = 0;
            for (let i = 0; i < APRON.round.length; i++) ground += t.ring[i] / APRON.round.length;
            f.ground.array[f.n] = ground;
            if (aprons < APRONS && t.h > 0 && !held) {
              const a = made.apron;
              dummy.position.set(t.x, 0, t.z);
              dummy.rotation.set(0, t.turn, 0);
              dummy.scale.set(t.w, 1, t.d);
              dummy.updateMatrix();
              a.main.setMatrixAt(aprons, dummy.matrix);
              put(a.dim.array, aprons, t.w, t.h, t.d, t.seed);
              put(a.info.array, aprons, t.base + BURIED, t.style, t.x, t.z);
              a.heights.array.set(t.ring, aprons * t.ring.length);
              aprons++;
            }
          }
          f.n++;
          towers++;
          if (made.glow && glows < made.per) {
            const wide = Math.max(t.w, t.d) * 6;
            dummy.position.set(t.x, t.base + SKY_DEEP + 1, t.z);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(wide, 1, wide);
            dummy.updateMatrix();
            made.glow.main.setMatrixAt(glows, dummy.matrix);
            put(made.glow.dim.array, glows, t.w, t.h, t.d, t.seed);
            glows++;
          }
        }
      }
      if (pass === 0) for (const f of made.forms) f.wet = f.n;
    }
    for (const f of made.forms) {
      f.main.count = f.n;
      f.main.instanceMatrix.needsUpdate = true;
      if (f.mirror) f.mirror.instanceMatrix.needsUpdate = true;
      f.dim.needsUpdate = true;
      f.info.needsUpdate = true;
      if (f.ground) f.ground.needsUpdate = true;
    }
    if (made.apron) {
      made.apron.main.count = aprons;
      made.apron.main.instanceMatrix.needsUpdate = true;
      made.apron.dim.needsUpdate = true;
      made.apron.info.needsUpdate = true;
      made.apron.heights.needsUpdate = true;
    }
    if (made.glow) {
      made.glow.main.count = glows;
      made.glow.main.instanceMatrix.needsUpdate = true;
      made.glow.dim.needsUpdate = true;
    }
    state.towers = towers;
  }

  const put = (array, i, a, b, c, d) => {
    array[i * 4] = a;
    array[i * 4 + 1] = b;
    array[i * 4 + 2] = c;
    array[i * 4 + 3] = d;
  };
  const setWave = (at, w) => at.value.set(w.age, w.mode, w.k, w.x);

  /** The distance from (x, z) to the nearest tower, each taken as the circle round its footprint. A cell not reached yet
   * is placed for it: made ahead where `ctx.cityAhead` said so, else at once. */
  ctx.cityGap = (x, z) => {
    let gap = Infinity;
    if (!city.on || !ctx.land || ctx.stand) return gap;
    const at = Math.floor(-z / CELL);
    for (let ci = at - GAP_CELLS; ci <= at + GAP_CELLS; ci++) {
      const list = cells.get(ci) ?? furtherOn(ci);
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        if (taken(t)) continue;
        gap = Math.min(gap, Math.hypot(t.x - x, t.z - z) - 0.5 * Math.hypot(t.w, t.d));
      }
    }
    return gap;
  };

  /** Someone will ask `ctx.cityGap` as far on as `z`: the cells to there are made ahead, a few a frame. */
  ctx.cityAhead = (z) => { wanted = Math.floor(-z / CELL) + GAP_CELLS; };

  // the towers on show (`cell -> towers`), or null
  ctx.cityStanding = () => (city.on && made && state.ready && object.visible ? cells : null);

  return {
    name: 'city',
    object,
    group: null,
    state,
    towers: () => [...cells.values()].flat(),
    music: () => music.state,
    build(seed, isStill = false) {
      still = isStill;
      const kind = ctx.world?.kind ?? 'ground';
      env.kind = kind;
      cells.clear();
      beyond.clear();
      wanted = -1;
      unsettled = [];
      city = pickCity(seed, kind, asked ?? (letIn('city', ctx.world?.place) ? 'on' : null) ?? (ctx.fold?.visit && ctx.fold.asked ? 'on' : null));
      city.grand = ctx.fold?.visit === true;
      if (ctx.land) {
        // (the land they were worked out on is the one taken now, as it lay then)
        const land = ctx.land.mirror;
        const known = early?.seed === seed && early.terrain === land && early.n === (land.morph?.n ?? 0) && kind === 'ground' && city.grand === early.grand;
        const settled = settleCity(city, env, known ? early.lists : null);
        early = null;
        city = settled.city;
        for (const [ci, list] of settled.cells) cells.set(ci, list);
      }
      if (city.on) ctx.city = true;
      else delete ctx.city;
      cell = null;
      drifting = false;
      morph = ctx.land?.mirror.morph?.n ?? 0;
      music.reset(seed);
      state.on = city.on;
      state.layout = city.layout;
      state.towers = 0;
      state.cell = null;
      const cls = classOf(kind, city.grand);
      if (made && (!city.on || made.cls !== cls)) drop(made);
      if (ahead) {
        if (city.on && !made && ahead.cls === cls) {
          const rec = ahead;
          ahead = null;
          show(rec);
        } else drop(ahead);
      }
      // meshes that are ready as the world is taken stand whole with it; only a late city rises
      rise = made?.ready ? 1 : 0;
    },
    /** The towers `build` will ask for, a cell of the city a piece, on the land made ahead: the first plan's, and another's where too few
     * of those stand near the flight. */
    ahead(seed, kind) {
      early = null;
      if (kind !== 'ground' || !ctx.land?.coming) return [];
      const grand = ctx.fold?.takes(seed, kind) === true;
      const next = pickCity(seed, kind, asked ?? (grand && ctx.fold.asked ? 'on' : null));
      next.grand = grand;
      if (!next.on) return [];
      const own = { seed, grand, terrain: null, n: 0, lists: new Map(), near: {} };
      early = own;
      const place = { ...env, kind };
      return layoutsOf(next).flatMap((layout, j, all) => Array.from({ length: NEAR_CELLS + 1 }, (_, i) => () => {
        if (all.slice(0, j).some((before) => own.near[before] >= TOWERS_MIN)) return;
        const land = ctx.land.coming(seed);
        if (own.terrain !== land || own.n !== (land.morph?.n ?? 0)) {
          own.terrain = land;
          own.n = land.morph?.n ?? 0;
          own.lists.clear();
          own.near = {};
          place.heightAt = (x, z, oct = 3) => land.height(x, z, oct);
          place.riverX = (z) => land.riverX(z);
          place.riverS = (z) => land.riverS(z);
          place.flightX = (z) => land.groundX(z);
        }
        const list = towersOf({ ...next, layout }, i - 1, place);
        own.lists.set(`${layout}:${i - 1}`, list);
        if (i > 0) own.near[layout] = (own.near[layout] ?? 0) + nearOf(list, place);
      }));
    },
    /** Make the meshes of the world `kind` of `seed` before its `build`. */
    prepare(kind, seed) {
      const folds = kind !== null && ctx.fold?.takes(seed, kind) === true;
      const next = kind === null ? null : pickCity(seed, kind, asked ?? (folds && ctx.fold.asked ? 'on' : null));
      const cls = classOf(kind, folds);
      if (!next?.on || shed || !ctx.shading || !ctx.land || made?.cls === cls) {
        drop(ahead);
        return;
      }
      if (ahead?.cls === cls) return;
      drop(ahead);
      ahead = make(cls);
    },
    waiting: () => Boolean(ahead?.compiling),
    update(frame) {
      shed = frame.budget?.wfx === false && asked === null;
      if (!city.on || !ctx.shading || !ctx.land) {
        object.visible = false;
        return;
      }
      ctx.city = true; // (a switch that hid the towers let go of it)
      object.visible = !shed && ctx.stand?.towers?.length !== 0; // (a land that holds them may have none up now)
      if (shed) return;
      // the first picture of the page does not wait behind the city's compile
      if (!made && !still && ctx.drawn === false) return;
      if (!made) show(make(classOf(city.kind, city.grand)));
      else if (still && !state.ready) join(made);
      const cam = frame.camera.position;
      const first = Math.floor(-cam.z / CELL) - 1;
      const entered = first !== cell;
      let dirty = entered;
      const drift = ctx.land.mirror.morph?.n ?? 0;
      if (drift !== morph && made.cls !== 'sky') {
        unsettled = [...cells.values()].flat();
      }
      morph = drift;
      if (unsettled.length) {
        for (const t of unsettled.splice(0, still ? unsettled.length : SETTLED)) settle(t);
        drifting = true;
      }
      if (drifting) {
        drifting = follow(still ? 1 : 1 - Math.exp(-(frame.dt ?? 0) * DRIFT_RATE));
        dirty = true;
      }
      if (dirty || ctx.stand?.towers) {
        cell = first;
        state.cell = first;
        write(first);
      }
      if (!still && !entered && !ctx.stand) makeAhead(first);
      heard.events = frame.events ?? NONE;
      heard.level = frameLevel(frame);
      heard.silent = Boolean(frame.cues?.mute || frame.cues?.pause) || (frame.u?.loud ?? 0) < 0.03;
      heard.bass = frame.u?.bass ?? 0;
      heard.section = frame.director?.section ?? frame.section ?? '';
      const m = music.step(frame.dt ?? 0, heard);
      // a still's time is its only clock: the rise is whole and nothing fires
      if (still) rise = 1;
      else if (state.ready) rise = Math.min(1, rise + (frame.dt ?? 0) / RISE_S);
      setWave(uni.wave0, m.waves[0]);
      setWave(uni.wave1, m.waves[1]);
      uni.hat.value = m.hat;
      uni.flip.value = m.flip;
      uni.drop.value = m.drop;
      uni.bass.value = m.bass;
      uni.camX.value = cam.x;
      uni.camZ.value = cam.z;
      // the towers come up from under the ground or the cloud
      made.group.position.y = (1 - ease(rise)) * -18;
      const reflecting = made.cls !== 'sky' && (frame.budget?.water ?? 1) >= 1 && rise >= 1
        && !(ctx.fold?.on && ctx.fold.lifted); // the standing land's water carries lights of its own
      state.reflecting = reflecting;
      for (const f of made.forms) if (f.mirror) f.mirror.count = reflecting ? f.wet : 0;
    },
    /** After this frame's atmosphere and lenses: whether one of them outlines every edge. */
    late() {
      if (uni) uni.traced.value = ctx.atmo?.name === 'blacklight' || ctx.lensTraces ? 1 : 0;
    },
    /** The world on show (a drawn land) or a switch hides the towers: the visit has no city for the others. */
    hide() {
      delete ctx.city;
    },
    dispose() {
      delete ctx.city;
      delete ctx.cityGap;
      delete ctx.cityAhead;
      delete ctx.cityStanding;
      drop(ahead);
      drop(made);
      cells.clear();
    },
  };
};
