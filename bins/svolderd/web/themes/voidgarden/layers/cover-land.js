/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The cover as a landscape: the layer that runs it (cover-land-plan.js the field, its clock and its heights,
// cover-land-flight.js the camera, tsl/cover-land.js the glass, tsl/cover-land-life.js what lives in it).
//
// A visit to the ground has it by the seed, from the track's second scene on, with a cover in hand and nothing else big
// in the visit (no city, no blobs, no land as bars, no lights that become the cover; the ground does not melt in it
// either). Without a cover it is never picked, so a screen that has none sees the visit's other things. Once picked it
// is made beside the frame, a slice a draw: the cover is read once at the field's own size, the columns' outlines are
// cut, then the materials are compiled; it waits for them, and for its moment. While it is up, the land's rings and the
// flora wear variants of their materials that go down under it, as they do for the liquid ground, and what is placed on
// the CPU reads the same through `ctx.melt.lift`. All of it is let go once it is over.
//
//   coverLandLayer(ctx, { asked })   the factory; `probe()` for the checks
//   ctx.coverLand.picked             whether this visit has it (the melt and the blobs leave it the ground)
//   ctx.coverLand.staged             whether it is on: the VJ changes no world and starts no moment meanwhile
//   ctx.coverLand.up                 whether the land is under it
//   ctx.coverLand.lift(x, z, h)      the height now of what stands at (x, z) on ground of height `h`
//   ctx.coverLand.aim(frame)         the camera to draw this frame from (steps the stage; before the layers' updates)
//   ctx.coverLand.park(z, dt)        where the flight waits meanwhile, or null
//   ctx.coverLand.focus              the distance the lens is focused at, or null
//   ctx.coverLand.room               what is left for the lenses, 1 to 0: they give way while it is up
//   `?vg-debug=coverland:on|off|demo|<seconds>`   on in every ground visit it could be in, with a made-up cover for want of
//                                    one; never; over and over to a made-up track; held at that second of it

import { ASKED } from '../debug.js';
import { coverFixture } from '../tsl/cover-blend.js';
import {
  FORMS, columnGeometry, createCoverLandNodes, createCoverLandTables,
} from '../tsl/cover-land.js';
import {
  LIFE, birdGeometry, birdsAt, createLifeMaterials, lampGeometry, pineGeometry, placeLife, spotOf,
} from '../tsl/cover-land-life.js';
import { createFlight } from './cover-land-flight.js';
import {
  COVER_LAND, DEMO_S, RISE_AT, createDemo, createHeights, createOutlines, createStage, demoOf, dressCover, fieldOf, fitsVisit, goneOf, pickCoverLand, shoreOf,
} from './cover-land-plan.js';
import { frameLevel } from './marks.js';
import { clamp, sst as smooth } from '../num.js';
import { ridersOf, twinsOf } from './riders.js';
import { heardOf } from '../by-ear.js';

/** The draws the page has made before anything is made: the first load's own compile is done by then. */
const SETTLE_DRAWS = 90;
/** The rows of outlines cut in one draw. */
const ROWS_A_DRAW = 8;
/** The step at which everything but the compile is done. */
const MADE = 8;
/** How far the near and the middle forms reach, units; and the same once the budget has shed the worlds' own effects. */
const REACH = Object.freeze({ near: 26, middle: 74, shed: Object.freeze([0, 40]) });
/** The bars a visit has shown its land before the field may come, and the last bar it may come in. */
const LAND_BARS = Object.freeze([2, 16]);
/** The distance buckets the columns are drawn in, near ones first. */
const BUCKETS = 48;
const NONE = Object.freeze([]);
const FORM_NAMES = Object.freeze(Object.keys(FORMS));
const LIFE_NAMES = Object.freeze(['pine', 'lamp', 'bird']);
/** What a stage hears of the made-up track as it is. */
const DEMO_KEYS = Object.freeze(['bpm', 'beat', 'bar', 'loud', 'part', 'tension', 'pending', 'drop']);

export const coverLandLayer = (ctx, { asked = ASKED?.coverland ?? null } = {}) => {
  const { T } = ctx;
  const object = new T.Group();
  const held = asked !== null && asked !== '' && Number.isFinite(Number(asked)) ? Number(asked) : null;
  const always = asked === 'on' || asked === 'demo' || held !== null;
  const stage = createStage();
  const s = stage.state;
  const place = { x: 0, y: 0, z: 0 };
  const cam = {};
  const eye = { x: 0, y: 0, z: 0 };
  const spot = { x: 0, z: 0 };
  const heard = {
    ok: false, ready: false, live: false, calm: false, bpm: 120, loud: 0, part: null, tension: 0, pending: false, drop: false, beat: false,
    bar: false, returned: false, bars: 0, grid: 0, long: 1,
  };
  const demo = createDemo();
  const frustum = new T.Frustum();
  const matrix = new T.Matrix4();
  const ball = new T.Sphere(new T.Vector3(), 1);
  const outlines = new Map(); // by the field's cells: the same for every cover
  let kit = null;
  let decided = false;
  let asIs = false; // whether the visit is a still's: nothing of it is the music's
  let picked = false;
  let shown = false; // whether any instance is drawn
  let returnedAt = -9; // the bar a section heard before came back in
  let seed = 0;
  let draws = 0;
  let sinking = false;
  let bars = 0;
  let beatWas = null;
  let demoT = 0;
  let heldAt = null;
  let parkedFrom = null;
  let parkedS = 0;
  let near = REACH.near;
  let middle = REACH.middle;
  let made = 0;
  const count = { near: 0, middle: 0, far: 0 };

  /** The picture this visit would rise from: the track's cover, or for the debug word a made-up one. */
  function pictureOf() {
    if (ctx.coverPicture) return ctx.coverPicture;
    if (!always || !globalThis.document) return null;
    ctx.coverStandIn ??= coverFixture(globalThis.document);
    return ctx.coverStandIn;
  }

  /** The picture's pixels at the field's own size. */
  function readPicture(picture, field) {
    const c = globalThis.document.createElement('canvas');
    c.width = field.cols;
    c.height = field.rows;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high';
    g.drawImage(picture, 0, 0, field.cols, field.rows);
    return g.getImageData(0, 0, field.cols, field.rows).data;
  }

  /** Begin a field from `picture`; `advance` makes it. */
  function begin(picture, light) {
    const field = fieldOf(picture.width / Math.max(1, picture.height), light);
    kit = {
      field, picture, source: picture, step: 0, ready: false, compiling: false, dropped: false, group: new T.Group(),
      meshes: {}, materials: [], geometries: [], sink: null, riders: [], tables: null,
    };
    made++;
  }

  const instances = (geometry, name, size, most) => {
    const a = new T.InstancedBufferAttribute(new Float32Array(most * size), size);
    a.setUsage(T.DynamicDrawUsage);
    geometry.setAttribute(name, a);
    return a;
  };
  function mesh(k, geometry, material, order = 0) {
    const m = new T.Mesh(geometry, material);
    m.frustumCulled = false;
    m.renderOrder = order;
    k.group.add(m);
    k.geometries.push(geometry);
    k.materials.push(material);
    return m;
  }

  /** The next slice of the making; whether everything but the compile is done. */
  function advance(k, whole) {
    const { field } = k;
    if (k.step === 0) {
      k.pixels = readPicture(k.picture, field);
      k.picture = null;
      if (!outlines.has(field.cells)) outlines.set(field.cells, createOutlines(field.cells));
      k.step = 1;
      if (!whole) return false;
    }
    if (k.step === 1) {
      if (!outlines.get(field.cells).step(whole ? field.cells : ROWS_A_DRAW)) return false;
      k.step = 2;
      if (!whole) return false;
    }
    if (k.step === 2) {
      k.dressed = dressCover(k.pixels, field);
      k.pixels = null;
      k.step = 3;
      if (!whole) return false;
    }
    if (k.step === 3) {
      k.heights = createHeights(field, k.dressed);
      k.flight = createFlight(field);
      k.step = 4;
      if (!whole) return false;
    }
    if (k.step === 4) {
      k.heights.carve(k.flight.offLane);
      k.step = 5;
      if (!whole) return false;
    }
    if (k.step === 5) {
      k.tables = createCoverLandTables(T, field, k.dressed, outlines.get(field.cells).table, k.heights.table);
      k.nodes = createCoverLandNodes(ctx, field, k.tables);
      for (const form of FORM_NAMES) {
        const geometry = new T.InstancedBufferGeometry().copy(columnGeometry(T, form));
        const cell = instances(geometry, 'aCell', 2, FORMS[form]);
        geometry.instanceCount = 0;
        k.meshes[form] = { mesh: mesh(k, geometry, k.nodes.material(form)), cell, n: 0 };
      }
      k.step = 6;
      if (!whole) return false;
    }
    if (k.step === 6) {
      populate(k);
      k.step = 7;
      if (!whole) return false;
    }
    if (k.step === 7) {
      sinkOf(k);
      k.step = MADE;
      if (whole || !ctx.gpu?.compile) k.ready = true;
      else compile(k);
    }
    return true;
  }

  /** The pines, the lanterns and the birds of a field. */
  function populate(k) {
    const { field } = k;
    const life = placeLife(field, k.dressed, k.flight, seed);
    const materials = createLifeMaterials(ctx, field, k.nodes);
    const pines = pineGeometry(T);
    const tree = instances(pines, 'aTree', 4, LIFE.trees);
    const foot = instances(pines, 'aFoot', 2, LIFE.trees);
    life.trees.forEach((t, n) => {
      spotOf(field, t.x, t.z, spot);
      tree.setXYZW(n, t.x, t.z, t.size, t.turn);
      foot.setXY(n, spot.x, spot.z);
    });
    pines.instanceCount = 0;
    const lamps = lampGeometry(T);
    const lampA = instances(lamps, 'aLampA', 4, LIFE.lamps);
    const lampB = instances(lamps, 'aLampB', 2, LIFE.lamps);
    life.lamps.forEach((l, n) => {
      spotOf(field, l.x, l.z, spot);
      lampA.setXYZW(n, spot.x + l.dx, spot.z + l.dz, l.up, l.luck);
      lampB.setXY(n, l.x, l.z);
    });
    lamps.instanceCount = 0;
    const birds = birdGeometry(T);
    const flock = new T.InstancedInterleavedBuffer(new Float32Array(LIFE.birds * 8), 8);
    flock.setUsage(T.DynamicDrawUsage);
    birds.setAttribute('aBirdA', new T.InterleavedBufferAttribute(flock, 4, 0));
    birds.setAttribute('aBirdB', new T.InterleavedBufferAttribute(flock, 4, 4));
    birds.instanceCount = 0;
    k.life = {
      light: life.light, trees: life.trees.length, lamps: life.lamps.length, flock,
      pine: mesh(k, pines, materials.pine), lamp: mesh(k, lamps, materials.lamp, 21), bird: mesh(k, birds, materials.bird),
    };
  }

  /** The variants of the land's and the flora's materials that go under. */
  function sinkOf(k) {
    const { sink } = k.nodes;
    k.sink = ctx.land.warmMelt(sink);
    k.riders = ridersOf(ctx, sink.ride);
  }

  function compile(k) {
    // two scenes: the field is drawn with the picture's own layers, the land with the backdrop
    const front = new T.Scene();
    front.add(k.group);
    const back = new T.Scene();
    twinsOf(back, k.riders, ctx.land.placeBars(k.sink));
    k.compiling = true;
    const over = (ok) => {
      k.compiling = false;
      if (k.dropped) free(k);
      else k.ready = ok; // a compile that failed leaves it unmade: the visit goes on without it
    };
    Promise.all([ctx.gpu.compile(front, ctx.camera), ctx.gpu.compile(back, ctx.camera)]).then(() => over(true), () => over(false));
  }

  function free(k) {
    for (const g of k.geometries) g.dispose();
    for (const m of k.materials) m.dispose();
    for (const r of k.riders) r.variant.dispose();
    for (const r of k.sink?.rings ?? NONE) r.material.dispose();
    k.tables?.dispose();
  }

  /** Let the field go, at once or when its running compile is over. */
  function drop() {
    if (!kit) return;
    under(false);
    const k = kit;
    kit = null;
    object.remove(k.group);
    k.dropped = true;
    if (!k.compiling) free(k);
  }

  /** Put the land under the field, or bring it back; asked every frame. A plant's mesh with nothing planted keeps its own
   * material: the renderer files an empty draw apart from a full one, and would build the other's shaders for it on the spot. */
  function under(want) {
    if (!want && !sinking) return;
    if (want && !sinking && !ctx.land.adoptMelt(kit.sink)) return;
    if (!want) ctx.land.dropMelt();
    const riders = kit?.riders ?? NONE;
    for (let i = 0; i < riders.length; i++) {
      const { mesh, own, variant } = riders[i];
      const worn = want && mesh.count > 0 ? variant : own;
      if (mesh.material !== worn) mesh.material = worn;
    }
    sinking = want;
  }

  /** Where the field rises: ahead of the camera across the flight's line, its foot at the land's own mean height, over the water. */
  function settle(from) {
    const { field } = kit;
    const terrain = ctx.terrain;
    place.z = from.z - COVER_LAND.ahead - field.halfZ;
    place.x = (terrain.flightX ?? terrain.riverX)?.(place.z) ?? 0;
    let sum = 0;
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) sum += Math.max(0, terrain.height(place.x + a * field.halfX * 0.4, place.z + b * field.halfZ * 0.4, 3));
    place.y = clamp(sum / 25, 1.4, 6);
    kit.flight.lay(place, kit.heights.standsAt, (x, z) => Math.max(0, terrain.height(x, z, 3)));
    kit.nodes.uni.at.value.set(place.x, place.y, place.z);
    kit.heights.rest();
    parkedFrom = null;
  }

  /** Whether this visit has it, decided at its first update: the other layers have been built by then. */
  function decide(frame) {
    decided = true;
    const facts = {
      kind: ctx.world?.place ?? ctx.world?.kind ?? 'ground', // (a drawn land has shapes of its own that do not go under)
      taken: ctx.coverLights?.chosen === true || frame.turns?.cover === false,
      city: ctx.city === true, blobs: ctx.liquid?.shown === true, melt: ctx.melt?.lifting === true,
      bars: Boolean(ctx.land?.bars) || ctx.barsWaiting === true, cover: pictureOf() !== null, scene: always ? 1 : frame.live?.scene ?? 0,
      wfx: frame.budget?.wfx !== false || always, level: frameLevel(frame),
    };
    picked = asked !== 'off' && fitsVisit(facts) && (always || pickCoverLand(seed, asIs ? null : heardOf(ctx.score, seed)));
  }

  /** A frame's seconds; the made-up track's run `pace` times as fast, and never past a beat. */
  const secondsOf = (frame) => (asked === 'demo' ? Math.min(frame.dt * ctx.coverLand.pace, 0.4) : frame.dt);

  /** What the stage hears of this frame. */
  function hear(frame) {
    const h = heard;
    const { director, vj, live } = frame;
    const d = director ?? {};
    const cues = frame.cues ?? {};
    const level = frameLevel(frame);
    h.live = level > 0 && !cues.pause && !cues.mute && live?.silent !== true;
    h.calm = level < 1;
    h.long = kit ? kit.field.halfZ / (COVER_LAND.long / 2) : 1;
    h.ready = kit?.ready === true;
    if (asked === 'demo') {
      demoT = h.ready ? demoT + secondsOf(frame) : 0;
      if (demoT > DEMO_S) {
        demoT = 0;
        stage.reset();
      }
      demoOf(demoT, secondsOf(frame), demo);
      h.ok = true;
      h.live = level > 0;
      h.returned = false;
      h.bars = LAND_BARS[0];
      h.grid = 0;
      for (const key of DEMO_KEYS) h[key] = demo[key];
      return h;
    }
    h.bpm = d.bpm || 120;
    h.loud = live?.features?.loud ?? frame.u?.loud ?? 0;
    h.part = vj?.part ?? d.section ?? null;
    h.tension = vj?.tension ?? 0;
    h.pending = d.pending === 'drop';
    h.beat = false;
    h.bar = false;
    h.drop = false;
    const events = frame.events ?? NONE;
    for (let i = 0; i < events.length; i++) {
      if (events[i].type === 'beat') h.beat = true;
      else if (events[i].type === 'section' && events[i].section === 'drop') h.drop = true;
    }
    const at = Math.floor((d.beat ?? 0) / 4);
    if (beatWas !== null && at !== beatWas) {
      h.bar = true;
      bars++;
    }
    beatWas = at;
    // it comes back between two bar lines: the next one takes it
    if (live?.song?.returned === true) returnedAt = bars;
    h.returned = bars - returnedAt <= 1;
    h.bars = asked === 'on' ? Math.max(bars, COVER_LAND.waitBars) : bars;
    h.grid = asked === 'on' ? 0 : vj?.sceneGrid ?? bars;
    const free = !vj?.warp?.kind && !vj?.journey?.kind && !vj?.moment?.kind && !vj?.drift?.on && (d.fadeDir ?? 0) === 0;
    h.ok = picked && free && frame.turns?.cover !== false && bars >= LAND_BARS[0] && (bars <= LAND_BARS[1] || asked === 'on') && ctx.melt?.lifting !== true
      && (always || frame.budget?.wfx !== false);
    return h;
  }

  /** The made-up track's kicks and hats, into the heights. */
  function strikeDemo() {
    if (demo.kick) kick(demo.kick);
    if (demo.hat) kit.heights.spark(demo.hat);
  }
  /** The kicks and hats of this frame, into the heights. */
  function strike(frame) {
    if (asked === 'demo') {
      strikeDemo();
      return;
    }
    const events = frame.events ?? NONE;
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if (e.type === 'kick' && e.gain !== 0) kick(e.amp ?? 1);
      else if (e.type === 'hat' || e.type === 'snare') kit.heights.spark(0.35 + 0.4 * (e.amp ?? 1));
    }
  }
  /** A ring runs out from the picture's middle, or from under the camera as it flies through. */
  function kick(amp) {
    const { field, flight, heights } = kit;
    const low = s.since > 0.8 && !s.calm;
    const k = low ? flight.wayOf(s.run) + 0.1 : 0.5;
    heights.kick((low ? flight.sideAt(k) / field.pitch : 0) + (field.cols - 1) / 2, k * field.rows, 0.7 * amp);
  }

  function lights() {
    const { uni } = kit.nodes;
    uni.reach.value.set(Math.max(near, 1), middle);
    uni.front.value = s.phase === 'off' ? -9 : s.t - RISE_AT;
    uni.leave.value = s.leave;
    uni.glow.value = s.glow;
    uni.wake.value = s.since >= 0 ? Math.exp(-s.since * 1.6) * s.strength : 0;
  }

  /** Write the heights' table, the lanterns' light in it. */
  function shape(dt, now, music, settled) {
    const { heights, field, tables, life } = kit;
    heights.step(dt, now, s, music, s.since >= 0 && !s.calm ? eye : null, settled);
    const { table } = heights;
    const lamp = 0.45 + 0.55 * s.glow;
    for (let i = 0; i < field.cells * field.cells; i++) table[i * 4 + 1] += life.light[i] * lamp;
    tables.heights.needsUpdate = true;
  }

  /** The columns in view, each in the form its distance asks for, near ones first. */
  const bucketOf = new Uint8Array(COVER_LAND.cells.full ** 2);
  const starts = new Uint32Array(BUCKETS + 1);
  const order = new Uint16Array(COVER_LAND.cells.full ** 2);
  const seen = new Uint16Array(COVER_LAND.cells.full ** 2);
  const away = new Float32Array(COVER_LAND.cells.full ** 2);
  function sort(camera) {
    const { field, heights, meshes } = kit;
    const { cells, cols, rows, pitch } = field;
    const { table } = heights;
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(matrix, camera.coordinateSystem ?? T.WebGLCoordinateSystem);
    const p = camera.position;
    let n = 0;
    starts.fill(0);
    for (let z = 0; z < rows; z++) {
      for (let x = 0; x < cols; x++) {
        const i = z * cells + x;
        const h = table[i * 4];
        if (table[i * 4 + 2] <= 0 && h < -COVER_LAND.sunk * 0.7) continue;
        const wx = place.x + (x - (cols - 1) / 2) * pitch;
        const wz = place.z - (z - (rows - 1) / 2) * pitch;
        const half = (h + COVER_LAND.sunk * 0.4) / 2;
        ball.center.set(wx, place.y + h - half, wz);
        ball.radius = half + pitch;
        if (!frustum.intersectsSphere(ball)) continue;
        const dy = Math.max(0, p.y - place.y - h);
        const d = Math.hypot(wx - p.x, wz - p.z, dy);
        const b = Math.min(BUCKETS - 1, Math.floor(Math.sqrt(d) * 3));
        seen[n] = i;
        away[i] = d;
        bucketOf[i] = b;
        starts[b + 1]++;
        n++;
      }
    }
    for (let b = 0; b < BUCKETS; b++) starts[b + 1] += starts[b];
    for (let k = 0; k < n; k++) order[starts[bucketOf[seen[k]]]++] = seen[k];
    meshes.near.n = 0;
    meshes.middle.n = 0;
    meshes.far.n = 0;
    for (let k = 0; k < n; k++) {
      const i = order[k];
      const form = away[i] < near && meshes.near.n < FORMS.near ? meshes.near
        : away[i] < middle && meshes.middle.n < FORMS.middle ? meshes.middle : meshes.far;
      const o = form.n++ * 2;
      form.cell.array[o] = i % cells;
      form.cell.array[o + 1] = Math.floor(i / cells);
    }
    for (const name of FORM_NAMES) {
      const form = meshes[name];
      form.mesh.geometry.instanceCount = form.n;
      form.cell.needsUpdate = true;
      count[name] = form.n;
    }
    const { life } = kit;
    life.pine.geometry.instanceCount = life.trees;
    life.lamp.geometry.instanceCount = life.lamps;
    life.bird.geometry.instanceCount = LIFE.birds;
    shown = true;
  }

  function flock(now) {
    birdsAt(now, s, kit.field, kit.flight, kit.life.flock.array);
    kit.life.flock.needsUpdate = true;
  }

  function hideAll() {
    if (!shown) return;
    shown = false;
    if (!kit) return;
    for (const name of FORM_NAMES) kit.meshes[name].mesh.geometry.instanceCount = 0;
    for (const name of LIFE_NAMES) kit.life[name].geometry.instanceCount = 0;
  }

  /** Where the camera is over the field: columns across and away, units over its foot. */
  function look() {
    const { field } = kit;
    eye.x = (cam.x - place.x) / field.pitch + (field.cols - 1) / 2;
    eye.y = cam.y - place.y;
    eye.z = (place.z - cam.z) / field.pitch + (field.rows - 1) / 2;
  }

  /** The made-up track played to `seconds` at once: a held still, the same for a seed, a cover and a time. */
  function playTo(seconds, from) {
    const h = heard;
    stage.reset();
    settle(from);
    h.ok = true;
    h.ready = true;
    h.live = true;
    h.calm = false;
    h.returned = false;
    h.bars = LAND_BARS[0];
    h.grid = 0;
    h.long = kit.field.halfZ / (COVER_LAND.long / 2);
    const dt = 1 / 60;
    const steps = Math.round(seconds / dt);
    const springs = Math.max(0, steps - 100);
    for (let n = 1; n <= steps; n++) {
      demoOf(n * dt, dt, demo);
      for (const key of DEMO_KEYS) h[key] = demo[key];
      stage.step(dt, h);
      strikeDemo();
      // the springs only matter for the last moments
      if (n >= springs) kit.heights.step(dt, n * dt, s, demo, null, n === springs);
    }
    demoT = seconds;
  }

  ctx.coverLand = {
    state: s,
    /** How many times as fast the made-up track runs: the checks turn it up where a frame takes a second. */
    pace: 1,
    get picked() { return picked; },
    get staged() { return s.phase !== 'off'; },
    get up() { return sinking; },
    get focus() { return s.phase === 'off' || !kit ? null : s.since > 0.5 && !s.calm ? 34 : 110; },
    /** The room left for the lenses, 1 to 0: they give way to the picture while it is up. */
    get room() { return s.phase === 'off' ? 1 : Math.max(1 - smooth(0, 1.2, s.t), s.leave > 0 ? smooth(1.2, COVER_LAND.leaveS, s.leave) : 0); },
    lift(x, z, h) {
      if (!sinking) return h;
      const { field } = kit;
      const dx = x - place.x;
      const dz = z - place.z;
      const shore = shoreOf(field, dx, dz);
      if (shore <= 0) return h;
      const r = Math.hypot(dx / field.halfX, dz / field.halfZ);
      const gone = shore * goneOf(s.t - RISE_AT, s.leave, r);
      return h + (Math.min(h, place.y - COVER_LAND.sunk - 2) - h) * gone;
    },
    /** Hold the made-up track at a second of it (null: as the address says), for the checks and the clips. */
    hold(seconds) { heldAt = seconds; },
    aim(frame) {
      if (!frame.looping) {
        const at = heldAt ?? held;
        const picture = at === null || !ctx.shading || !ctx.land || (ctx.world?.place ?? ctx.world?.kind ?? 'ground') !== 'ground' ? null : pictureOf();
        if (!picture) {
          if (s.phase !== 'off') stage.cut(); // a still is the land's own picture
          return frame.cam;
        }
        if (kit && kit.source !== picture) drop();
        if (!kit) {
          begin(picture, false);
          while (!advance(kit, true));
        }
        playTo(at, frame.cam);
      } else {
        const was = s.phase;
        const gap = !(frame.dt < 1) || frame.gapS > 1;
        const h = hear(frame);
        // held in one place (a look run): the stage stands still at its second
        if (held !== null) {
          if (kit?.ready && s.phase === 'off') playTo(held, frame.cam);
        } else {
          if (s.phase !== 'off' && (gap || frameLevel(frame) <= 0 || !kit)) {
            stage.cut();
            if (asked === 'demo') demoT = DEMO_S; // the made-up track begins again
          } else stage.step(secondsOf(frame), h);
          if (was === 'off' && s.phase !== 'off') settle(frame.cam);
        }
      }
      if (s.phase === 'off' || !kit) return frame.cam;
      Object.assign(cam, frame.cam);
      kit.flight.pose(cam, s, place, cam.aspect);
      return cam;
    },
    park(z, dt) {
      if (s.phase === 'off' || !kit || held !== null) return null;
      const to = kit.flight.parkZ(s, place, parkedFrom ?? z);
      if (to === null) return null;
      if (parkedFrom === null) {
        parkedFrom = z;
        parkedS = 0;
      } else parkedS += dt;
      return parkedFrom + (to - parkedFrom) * smooth(0, 2.6, parkedS);
    },
    probe: () => ({
      picked, phase: s.phase, t: s.t, since: s.since, run: s.run, press: s.press, relief: s.relief, held: kit?.flight?.held ?? 0,
      ready: kit?.ready === true, made, sinking, count: { ...count }, place: { ...place }, cam: { ...cam },
      field: kit ? { ...kit.field } : null, trees: kit?.life?.trees ?? 0, lamps: kit?.life?.lamps ?? 0,
      materials: kit ? [...kit.materials, ...(kit.sink?.rings ?? NONE).map((r) => r.material), ...kit.riders.map((r) => r.variant)] : [],
      heights: kit?.heights?.table ?? null,
    }),
  };

  return {
    name: 'coverland',
    group: null,
    object,
    build(next, still = false) {
      asIs = still;
      stage.reset();
      drop();
      seed = next;
      returnedAt = -9;
      decided = false;
      picked = false;
      bars = 0;
      beatWas = null;
      demoT = 0;
    },
    update(frame) {
      if (!frame.looping) {
        if (s.phase === 'off' || !kit) {
          under(false);
          hideAll();
          return;
        }
        if (kit.group.parent !== object) object.add(kit.group);
        near = REACH.near;
        middle = REACH.middle;
        look();
        lights();
        shape(0, s.t, demo, false);
        flock(s.t);
        sort(frame.camera);
        under(true);
        return;
      }
      draws++;
      if (!decided && ctx.drawn !== false) decide(frame);
      if (picked && !s.done && !kit && ctx.shading && ctx.land && draws > (always ? 2 : SETTLE_DRAWS) && !ctx.land.bars) {
        const picture = pictureOf(); // (a new cover may still be on its way)
        if (picture) begin(picture, (frame.budget?.rings ?? 1) < 1);
      }
      // another cover came before it rose: it is made again from that one
      if (kit && s.phase === 'off' && !s.done && !kit.compiling && kit.source !== pictureOf()) drop();
      if (kit && !kit.ready && !kit.compiling && kit.step < MADE) advance(kit, false);
      // over: the land's own materials are back in this picture, and the field is let go
      if (s.phase === 'off') {
        under(false);
        hideAll();
        if (kit && s.done && asked !== 'demo') drop();
        return;
      }
      if (!kit?.ready) return;
      if (kit.group.parent !== object) object.add(kit.group);
      const shed = frame.budget?.wfx === false;
      near = shed ? REACH.shed[0] : REACH.near;
      middle = shed ? REACH.shed[1] : REACH.middle;
      look();
      if (held === null) strike(frame);
      lights();
      if (held === null) shape(secondsOf(frame), s.t, asked === 'demo' ? demo : frame.live?.bands ?? null, false);
      else shape(0, s.t, demo, false);
      flock(s.t);
      sort(frame.camera);
      under(true);
    },
    /** After this frame's air and lenses: whether one of them outlines every edge. */
    late() {
      if (kit?.nodes) kit.nodes.uni.soft.value = ctx.atmo?.name === 'blacklight' || ctx.lensTraces || ctx.neonLens === true ? 1 : 0;
    },
    /** The layer is switched off: the land is whole again. */
    hide() {
      stage.cut();
      under(false);
    },
    probe: () => ctx.coverLand.probe(),
    dispose() {
      drop();
      outlines.clear();
      delete ctx.coverLand;
      delete ctx.coverStandIn;
    },
  };
};
