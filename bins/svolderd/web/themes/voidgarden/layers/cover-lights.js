/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The layer of the lights that become the cover (cover-lights-plan.js the clock, the ways and the table,
// cover-glass-plan.js the panes; tsl/cover-lights.js, tsl/cover-glass.js and tsl/cover-glow.js the shaders). Three draws and
// a pass: the lights, the few that run ahead as ribbons (one material), the glass, and the light all of it throws on the
// world, drawn into the air's target after the scene's depth exists (`ctx.air.light`). Nothing is allocated in a frame: the
// tables are written when the effect begins (homes, seats, panes) and the lights' once more at the burst (where each comes to
// rest). It shows in `LIGHTS.share` of the visits with a city or stars, once, on a build or, in a song that only goes on, on a
// phrase line; `?vg-debug=coverlights:on` repeats it, `:off` keeps it away, `:<seconds>` holds that moment. Everything is made
// and compiled beside the frame in a chosen visit only, and let go at the next one that is not. While it is up the scene's
// light is turned down (`ctx.u.fade`, which is written afresh every frame).
//
//   coverLightsLayer(ctx)   the factory; reads `ctx.coverArt` (the track's cover as a canvas; none: never),
//                           `ctx.cityStanding()` (the towers on show) and `ctx.shading` (the stars, the sky's colours)
//   ctx.coverLights.up      whether it is on screen (other big effects wait)
//   ctx.coverLights.hold(s) draw the moment `s` seconds in (null: as the address says), for stills and clips
//   probe()                 -> `{ state, ready, chosen, lights, panes, glow, up }` for the checks

import {
  LIGHTS, STRIDE, analyse, createLights, dimOf, gridOf, heldLights, lampsAt, lampsOf, land, leadersOf, lightsVisit, lightsWord,
  movesOf, quadsOf, reliefOf, restLamps, seat,
} from './cover-lights-plan.js';
import {
  GLASS_ATTRIBUTES, GLASS_STRIDE, cutShapes, glassMesh, glassRoom,
} from './cover-glass-plan.js';
import { createCoverLightsNodes, poseUniforms } from '../tsl/cover-lights.js';
import { createCoverGlassNodes } from '../tsl/cover-glass.js';
import { createCoverGlowNodes } from '../tsl/cover-glow.js';
import { createAhead } from './ahead.js';
import { FORMS } from './city-plan.js';
import { formGeometry } from '../tsl/city.js';
import { HEAVY } from '../vj/state.js';

/** The draws the page has made before anything is compiled: the first load's own compile is done by then. */
const SETTLE_DRAWS = 90;
/** A forced visit starts again this long after it ended, and drops this long after it began. */
const AGAIN_S = 4;
const FORCED_DROP_S = 6.2;
/** The pieces of a ribbon, the light the picture throws on the world, and the bands a still breathes with. */
const PIECES = 18;
const THROW = 1.7;
const STILL_BANDS = Object.freeze([0.3, 0.25, 0.2]);
/** The panes are up from this second on, and gone this long after the burst. */
const GLASS_FROM = 1.2;
const GLASS_TO = 2.6;
/** Seconds after the drop until the lights inside the panes have taken the beads' place (the shaders' fade). */
const HANDS_OVER = 0.1;
const NONE = Object.freeze([]);

export const coverLightsLayer = (ctx) => {
  const { T } = ctx;
  const word = lightsWord(globalThis.location?.search);
  const held = word !== null && !Number.isNaN(Number(word)) ? Number(word) : null;
  const lite = globalThis.matchMedia?.('(pointer: coarse)')?.matches === true;
  const side = lite ? LIGHTS.lite : LIGHTS.side;
  const dust = lite ? LIGHTS.liteDust : LIGHTS.dust;
  const ahead = lite ? LIGHTS.liteLeaders : LIGHTS.leaders;
  const lampCount = lite ? LIGHTS.liteLamps : LIGHTS.lamps;
  const object = new T.Group();
  const clock = createLights();
  const still = {};
  const eye = { x: 0, y: 0, z: 0 };
  const size = new T.Vector2();
  let pose = null; // the picture's place and clocks, read by every shader of the effect
  let nodes = null;
  let made = null; // `{ lights, leaders, glass, cover, relief, meshes, materials, ready, compiling, dropped }`
  let glow = null; // the light on the world: `{ material, uni, lamps, quad }`
  const early = createAhead(ctx);
  let forms = null;
  let art = null; // the canvas `look` was read from
  let look = null;
  let shapes = null; // the outlines `look`'s shapes are cut along
  let moves = null;
  let lamps = null;
  let lampNow = null;
  let panes = 0;
  let warm = false; // its pass may draw on this frame
  let shining = false; // the light on the world is drawn this frame
  let shafts = false; // and the air's shafts were drawn into its target before it
  let chosen = false;
  let seed = 0;
  let draws = 0;
  let born = null; // the bar this visit came in
  let count = 0;
  let seated = false;
  let landed = false;
  let hung = false; // the picture has been placed before the camera
  let forced = null; // the second a check holds
  let kick = 0;
  const bands = [0, 0, 0];
  let after = 0; // seconds since a forced one ended
  let up = false;
  let pieces = null;

  const towers = () => {
    const cells = ctx.cityStanding?.();
    if (!cells) return NONE;
    forms ??= FORMS.map((name) => {
      const g = formGeometry(T, name);
      const quads = quadsOf(g.getAttribute('position').array, g.getAttribute('normal').array, g.getAttribute('aQ').array, g.getAttribute('aE').array);
      g.dispose();
      return quads;
    });
    const out = [];
    for (const list of cells.values()) for (const t of list) if (t.h > 1.5) out.push(t);
    return out;
  };

  /** Read the cover into lights and shapes, when it is a new one; the cutting waits for the next frame of a live page. */
  function read(whole) {
    const canvas = ctx.coverArt ?? null;
    if (canvas !== art) {
      art = canvas;
      look = null;
      shapes = null;
      seated = false;
      if (!canvas || !(canvas.width > 0 && canvas.height > 0)) return false;
      const [cols, rows] = gridOf(canvas.width / canvas.height, side);
      pieces ??= globalThis.document.createElement('canvas');
      pieces.width = cols;
      pieces.height = rows;
      const c2 = pieces.getContext('2d', { willReadFrequently: true });
      c2.imageSmoothingQuality = 'high';
      c2.drawImage(canvas, 0, 0, cols, rows);
      look = analyse(c2.getImageData(0, 0, cols, rows).data, cols, rows);
      if (!whole) return false;
    }
    if (look === null) return false;
    shapes ??= cutShapes(look.shard, look.shards.length, look.cols, look.rows, look.tone);
    return true;
  }

  function dispose(rec) {
    for (const g of rec.geometries) g.dispose();
    for (const m of rec.materials) m.dispose();
    rec.cover?.dispose();
    rec.relief?.dispose();
  }

  function free() {
    unlight();
    const pass = glow;
    glow = null;
    if (pass) early.free(pass, () => pass.dispose());
    const gone = made;
    made = null;
    if (!gone) return;
    gone.dropped = true;
    for (const m of gone.meshes) object.remove(m);
    if (!gone.compiling) dispose(gone);
  }

  /** A store of `count` lights drawn with the shape `geometry`. */
  function store(geometry, count) {
    const data = new Float32Array(count * STRIDE);
    const buffer = new T.InstancedInterleavedBuffer(data, STRIDE);
    for (let i = 0; i < STRIDE / 4; i++) geometry.setAttribute(`cl${i}`, new T.InterleavedBufferAttribute(buffer, 4, i * 4));
    geometry.instanceCount = count;
    return { geometry, buffer, data };
  }

  const shapeOf = (across, along) => {
    const geometry = new T.InstancedBufferGeometry();
    const at = [];
    const index = [];
    for (let i = 0; i <= along; i++) at.push(-1, (2 * i) / along - 1, 0, across, (2 * i) / along - 1, 0);
    for (let i = 0; i < along; i++) index.push(2 * i, 2 * i + 1, 2 * i + 3, 2 * i, 2 * i + 3, 2 * i + 2);
    geometry.setAttribute('position', new T.Float32BufferAttribute(at, 3));
    geometry.setIndex(index);
    return geometry;
  };

  /** Make the stores, the glass and the materials, and compile them away from the frame (a still draws them as they are). */
  function make(compile) {
    pose ??= poseUniforms(T, ctx.S);
    nodes ??= { lights: createCoverLightsNodes(ctx, pose), glass: createCoverGlassNodes(ctx, pose) };
    const lights = store(shapeOf(1, 1), side * side + dust);
    const leaders = store(shapeOf(1, PIECES), ahead);
    const room = glassRoom();
    const table = new T.InterleavedBuffer(room.data, GLASS_STRIDE);
    const sheet = new T.BufferGeometry();
    sheet.setAttribute('position', new T.InterleavedBufferAttribute(table, 3, 0));
    let from = 0;
    GLASS_ATTRIBUTES.forEach((n, i) => {
      sheet.setAttribute(`cg${i}`, new T.InterleavedBufferAttribute(table, n, from));
      from += n;
    });
    sheet.setIndex(new T.BufferAttribute(room.index, 1));
    const material = nodes.lights.material();
    const glassy = nodes.glass.material();
    const mesh = (geometry, own, order) => {
      const m = new T.Mesh(geometry, own);
      m.frustumCulled = false;
      m.renderOrder = order;
      return m;
    };
    const rec = {
      lights, leaders, room, table, sheet,
      swarm: mesh(lights.geometry, material, 31), runners: mesh(leaders.geometry, material, 31), glass: mesh(sheet, glassy, 30),
      geometries: [lights.geometry, leaders.geometry, sheet], materials: [material, glassy],
      cover: null, relief: null, ready: false, compiling: false, dropped: false,
    };
    rec.meshes = [rec.glass, rec.swarm, rec.runners];
    made = rec;
    seated = false;
    const join = () => {
      rec.compiling = false;
      if (rec.dropped) {
        dispose(rec);
        return;
      }
      rec.ready = true;
      for (const m of rec.meshes) {
        m.visible = false;
        object.add(m);
      }
    };
    if (!compile || !ctx.gpu?.compile) {
      join();
      return;
    }
    const scene = new T.Scene();
    for (const m of rec.meshes) scene.add(m);
    rec.compiling = true;
    Promise.resolve(ctx.gpu.compile(scene, ctx.camera)).then(join, join);
  }

  /** The pass of the light on the world, once the scene's depth exists. -> whether it may draw on this frame (`live`: not
   * before it is compiled). */
  function makeGlow(live) {
    const depth = ctx.chainTextures?.depth ?? null;
    const scene = ctx.chainTextures?.scene ?? null;
    if (!depth || !scene || !ctx.air) return false;
    if (glow) return early.ready(glow, (rec) => shine(rec, true), live);
    const rec = createCoverGlowNodes({ T, S: ctx.S, depth, scene, near: ctx.camera.near, far: ctx.camera.far, lamps: lampCount });
    rec.quad = new T.QuadMesh(rec.material);
    glow = rec;
    return early.ready(rec, (pass) => shine(pass, true), live);
  }

  /** Draw the light into the air's target: over the shafts when they were drawn there, else over nothing. `back` is the
   * smaller picture the land was drawn in, when there is one. */
  function shine(rec, clear, back = null) {
    const a = ctx.air;
    const { renderer } = ctx.gpu;
    renderer.getDrawingBufferSize(size);
    const w = Math.max(2, Math.ceil(size.x / 2));
    const h = Math.max(2, Math.ceil(size.y / 2));
    a.size(w, h);
    // the land and the water come from a smaller picture when the budget lowers the backdrop, and their depth in its pixels
    const drawn = back ?? ctx.chainTextures?.scene?.image;
    rec.uni.grid.value.set(drawn?.width > 1 ? drawn.width : size.x, drawn?.height > 1 ? drawn.height : size.y);
    const was = renderer.autoClear;
    renderer.autoClear = clear;
    renderer.setRenderTarget(a.target);
    rec.quad.render(renderer);
    renderer.autoClear = was;
  }
  const lightNow = (back) => { if (glow && warm && shining) shine(glow, !shafts, back); };

  function unlight() {
    shining = false;
    const a = ctx.air;
    if (!a || a.light !== lightNow) return;
    a.light = null;
    if (!a.draw) {
      a.uniforms.shaftOn.value = 0;
      a.size(1, 1);
    }
  }

  /** Homes, seats and panes, from where the camera is now. */
  function sit(camera) {
    eye.x = camera.position.x;
    eye.y = camera.position.y;
    eye.z = camera.position.z;
    const from = { cam: eye, towers: towers(), forms, dust, count: ahead };
    moves = movesOf(look, seed);
    count = seat(made.lights.data, look, moves, from);
    made.lights.geometry.instanceCount = count;
    made.lights.buffer.needsUpdate = true;
    leadersOf(made.leaders.data, look, from);
    made.leaders.buffer.needsUpdate = true;
    // the panes, the ones that will come nearest last: they are drawn over the others
    const order = shapes.map((loops, k) => ({ loops, move: moves[k] })).filter((p) => p.loops.length).sort((a, b) => a.move.vz - b.move.vz);
    const mesh = glassMesh(T, order, made.room);
    panes = mesh ? order.length : 0;
    made.sheet.setDrawRange(0, mesh?.indices ?? 0);
    made.table.needsUpdate = true;
    made.sheet.index.needsUpdate = true;
    made.cover?.dispose();
    made.relief?.dispose();
    made.cover = new T.CanvasTexture(art);
    made.cover.colorSpace = T.SRGBColorSpace;
    made.cover.generateMipmaps = true;
    made.cover.minFilter = T.LinearMipmapLinearFilter;
    made.cover.anisotropy = 4;
    made.relief = new T.DataTexture(reliefOf(look), look.cols, look.rows);
    made.relief.minFilter = T.LinearFilter;
    made.relief.magFilter = T.LinearFilter;
    made.relief.needsUpdate = true;
    nodes.glass.setCover(made.cover, made.relief);
    nodes.glass.uni.gain.value = look.gain;
    pose.wide.value = look.cols / look.rows;
    pose.rows.value = look.rows;
    lamps = lampsOf(look, moves, lampCount);
    lampNow ??= new Float32Array(lampCount * 8);
    seated = true;
    landed = false;
    hung = false;
  }

  /** The land's height ahead of `eye`, read on a coarse net and drawn straight between its points. */
  function groundAhead() {
    const height = ctx.terrain?.height;
    if (typeof height !== 'function') return () => 0;
    const [nx, nz, sx, sz] = [28, 16, 9, 6];
    const x0 = eye.x - (nx * sx) / 2;
    const z0 = eye.z - 26 - nz * sz;
    const net = new Float32Array((nx + 1) * (nz + 1));
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) net[j * (nx + 1) + i] = height(x0 + i * sx, z0 + j * sz);
    return (x, z) => {
      const u = Math.min(nx - 1e-3, Math.max(0, (x - x0) / sx));
      const v = Math.min(nz - 1e-3, Math.max(0, (z - z0) / sz));
      const i = Math.floor(u);
      const o = Math.floor(v) * (nx + 1) + i;
      const a = net[o] + (net[o + 1] - net[o]) * (u - i);
      const b = net[o + nx + 1] + (net[o + nx + 2] - net[o + nx + 1]) * (u - i);
      return a + (b - a) * (v - Math.floor(v));
    };
  }

  function rest(camera) {
    eye.x = camera.position.x;
    eye.y = camera.position.y;
    eye.z = camera.position.z;
    land(made.lights.data, count, { cam: eye, towers: towers(), forms, wide: look.cols / look.rows, ground: groundAhead() });
    restLamps(lamps, made.lights.data, count);
    landed = true;
    made.lights.buffer.needsUpdate = true;
  }

  /** Turn the vectors `a` and `b` (at right angles) by `angle` in their own plane. */
  const swing = (a, b, angle) => {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const { x, y, z } = a;
    a.set(x * c - b.x * s, y * c - b.y * s, z * c - b.z * s);
    b.set(b.x * c + x * s, b.y * c + y * s, b.z * c + z * s);
  };

  /** The picture stands before the camera, sized to the screen. */
  function hang(camera, t) {
    const e = camera.matrixWorld.elements;
    pose.right.value.set(e[0], e[1], e[2]);
    pose.up.value.set(e[4], e[5], e[6]);
    pose.out.value.set(e[8], e[9], e[10]);
    // it sways, so that it is a thing in the air and no overlay
    swing(pose.right.value, pose.out.value, 0.21 * Math.sin(t * 0.62 + 0.9));
    swing(pose.up.value, pose.out.value, 0.05 * Math.sin(t * 0.47 + 2.1));
    const tall = LIGHTS.away * Math.tan((camera.fov * Math.PI) / 360);
    const half = Math.min(tall * LIGHTS.tall, (tall * camera.aspect * LIGHTS.wide) / (look.cols / look.rows));
    pose.half.value = half * (1 + 0.018 * kick);
    pose.origin.value.copy(camera.position);
    pose.origin.value.x -= e[8] * LIGHTS.away;
    pose.origin.value.y -= e[9] * LIGHTS.away;
    pose.origin.value.z -= e[10] * LIGHTS.away;
    hung = true;
  }

  const frameOf = { origin: null, right: null, up: null, out: null, half: 0 };
  /** The numbers of the light on the world for this frame. */
  function aim(state, camera, fade) {
    const { uni } = glow;
    const e = camera.matrixWorld.elements;
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    uni.eye.value.copy(camera.position);
    uni.ahead.value.set(-e[8], -e[9], -e[10]);
    uni.across.value.set(e[0], e[1], e[2]).multiplyScalar(tan * camera.aspect);
    uni.over.value.set(e[4], e[5], e[6]).multiplyScalar(tan);
    uni.t.value = state.t;
    uni.fog.value = 0.5 * (ctx.env?.fogD?.value ?? 0.005);
    uni.water.value = (ctx.world?.kind ?? 'ground') === 'sky' ? 0 : 1;
    uni.level.value = THROW * fade;
    for (const k of ['origin', 'right', 'up', 'out']) {
      uni[k].value.copy(pose[k].value);
      frameOf[k] = pose[k].value;
    }
    uni.half.value = frameOf.half = pose.half.value;
    uni.wide.value = pose.wide.value;
    uni.gain.value = look.gain;
    uni.shown.value = state.since < 0 ? Math.min(1, Math.max(0, (state.t - 1.8) / 1.1)) : Math.max(0, 1 - state.since / 0.2);
    glow.setCover(made.cover);
    lampsAt(lamps, state, frameOf, lampNow);
    // the picture shines with the music
    const beat = 1 + 0.35 * bands[0] + 0.25 * kick;
    for (let i = 0; i < lamps.length; i++) {
      const o = i * 8;
      glow.lamps[i * 2].set(lampNow[o], Math.max(1.2, lampNow[o + 1]), lampNow[o + 2], lampNow[o + 3]);
      glow.lamps[i * 2 + 1].set(lampNow[o + 4] * beat, lampNow[o + 5] * beat, lampNow[o + 6] * beat, 0);
    }
  }

  const gone = () => {
    up = false;
    unlight();
    if (made) for (const m of made.meshes) m.visible = false;
  };

  function draw(state, camera, throws = true) {
    const active = state.phase === 'gather' || state.phase === 'hang' || state.phase === 'burst';
    if (!active || !made?.ready) {
      gone();
      return;
    }
    if (!seated) sit(camera);
    if (state.since < 0) hang(camera, state.t);
    else if (!landed) {
      // (a still has no frame before its burst)
      if (!hung) hang(camera, state.t - state.since);
      rest(camera);
    }
    const fade = ctx.u.fade.value;
    pose.t.value = state.t;
    pose.since.value = state.since;
    pose.draw.value = state.draw;
    pose.fade.value = fade;
    pose.tint.value.copy(ctx.u.colAccent.value);
    pose.kick.value = kick;
    pose.bands.value.set(bands[0], bands[1], bands[2]);
    const g = nodes.glass.uni;
    ctx.gpu?.renderer?.getDrawingBufferSize?.(size);
    g.pixel.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, size.y);
    if (ctx.env) {
      g.sunDir.value.copy(ctx.env.sunDir.value);
      g.sunC.value.copy(ctx.env.sunC.value).multiplyScalar(ctx.env.sunI.value);
      g.horC.value.copy(ctx.env.horC.value);
      g.zenC.value.copy(ctx.env.zenC.value);
    }
    ctx.u.fade.value *= dimOf(state);
    const torn = state.since >= 0;
    // the beads lie on the hanging sheet until the panes have lit their own; what flies home lies behind the flying glass
    const behind = state.since >= HANDS_OVER;
    made.swarm.renderOrder = behind ? 29 : 31;
    made.runners.renderOrder = behind ? 29 : 31;
    made.swarm.visible = true;
    made.runners.visible = state.since < 1.2;
    made.glass.visible = panes > 0 && (torn ? state.since < GLASS_TO : state.t > GLASS_FROM);
    shining = throws && glow !== null;
    if (shining) aim(state, camera, fade);
    else unlight();
    up = true;
  }

  ctx.coverLights = {
    get up() { return up; },
    /** Whether this visit may have them (the cover's landscape leaves it to them). */
    get chosen() { return chosen; },
    hold(s) { forced = s; seated = false; },
  };

  return {
    name: 'coverlights',
    object,
    group: null,
    hide: gone,
    /** After every layer's update: the air's target is read this frame, for the shafts, this light, or both. */
    late() {
      const a = ctx.air;
      if (!shining || !up || !a || !glow || !warm) return;
      shafts = a.uniforms.shaftOn.value > 0 && a.draw !== null;
      a.uniforms.shaftOn.value = 1;
      a.light = lightNow;
    },
    build(next) {
      seed = next;
      clock.cut();
      seated = false;
      after = 0;
      born = null;
      gone();
      const kind = ctx.world?.kind ?? 'ground';
      // (a drawn place has no windows and a sky of its own: they keep off it)
      chosen = word !== 'off' && LIGHTS.kinds.includes(kind) && (word !== null || (!ctx.world?.place && lightsVisit(next, kind)));
      if (!chosen && forced === null) free();
    },
    update(frame) {
      const dt = frame.dt ?? 0;
      const open = LIGHTS.kinds.includes(ctx.world?.kind ?? 'ground');
      // a still: the held moment, a function of the seed, the second and the cover
      if (!frame.looping) {
        const s = forced ?? held;
        if (s === null || !open || !read(true)) {
          gone();
          return;
        }
        if (!made) make(false);
        warm = makeGlow(false);
        pose.tear.value = 1;
        kick = 0;
        for (let i = 0; i < 3; i++) bands[i] = STILL_BANDS[i];
        draw(heldLights(s, still), frame.camera);
        return;
      }
      draws++;
      born ??= Math.floor((frame.director?.beat ?? 0) / 4);
      if (!open || (!chosen && forced === null)) {
        gone();
        return;
      }
      if (!read(false)) {
        clock.cut();
        gone();
        return;
      }
      const light = frame.u?.light ?? 1;
      const pays = frame.budget?.vjfx !== false || word !== null;
      if (!made && pays && draws > (word === null ? SETTLE_DRAWS : 2)) make(true);
      // the light on the world goes with the worlds' effects
      const throws = frame.budget?.wfx !== false || word !== null;
      warm = made !== null && throws && makeGlow(true);
      if (!made?.ready) return;
      const events = frame.events ?? NONE;
      let part = null;
      kick *= Math.exp(-dt * 5);
      for (let i = 0; i < events.length; i++) {
        const e = events[i];
        if (e.type === 'vj-part') part = e.part;
        else if (e.type === 'section') part ??= e.section;
        else if (e.type === 'kick') kick = Math.max(kick, (e.amp ?? 0.5) * light);
      }
      const heard = frame.patch?.live ? frame.patch.get('lights') : (frame.u?.bass ?? 0);
      for (let i = 0; i < 3; i++) {
        const to = ((i === 0 ? heard : i === 1 ? frame.u?.mid : frame.u?.high) || 0) * light;
        bands[i] += (to - bands[i]) * (1 - Math.exp(-dt * (to > bands[i] ? 16 : 5)));
      }
      if (held !== null || forced !== null) {
        pose.tear.value = 1;
        draw(heldLights(forced ?? held, still), frame.camera, throws);
        return;
      }
      const V = frame.vj;
      const busy = Boolean(V?.warp?.kind || V?.journey?.kind) || HEAVY.includes(V?.moment?.kind)
        || ctx.liquid?.shown === true || ctx.melt?.lifting === true || ctx.melt?.coming === true || ctx.fold?.visit === true;
      const hold = Boolean(frame.director?.still || frame.cues?.pause || frame.cues?.mute || light <= 0);
      const stars = ctx.shading?.env.stars.value ?? 0;
      let ok = !busy && pays && !hold && frame.live?.silent !== true && (ctx.city === true || stars > LIGHTS.starsAbove)
        && (V?.sceneLeft ?? LIGHTS.wait) >= LIGHTS.wait && frame.turns?.lights !== false; // (vj/turns.js: another show had this scene)
      let beat = frame.director?.beat ?? 0;
      let pending = frame.director?.pending ?? null;
      let goes = V?.part === 'groove' && Math.floor(beat / 4) - born >= LIGHTS.settles && V.sceneLeft >= LIGHTS.whole;
      if (word === 'on') {
        ok = !hold;
        goes = false;
        pending = null;
        const { state } = clock;
        if (state.phase === 'idle') part = 'build';
        else part = state.since < 0 && state.t >= FORCED_DROP_S ? 'drop' : null;
        if (state.phase === 'done') {
          after += dt;
          if (after > AGAIN_S) {
            after = 0;
            seated = false;
            clock.cut();
          }
        }
        beat = state.t * 2;
      }
      const state = clock.step({
        dt, beat, part, pending, ok, hold, goes, grid: V?.sceneGrid ?? null, abort: !pays || (word === null && busy),
      });
      pose.tear.value = state.soft || light < 1 ? 0.22 : 1;
      draw(state, frame.camera, throws);
    },
    probe: () => ({ state: clock.state, ready: made?.ready === true, chosen, lights: count, panes, glow: shining && glow !== null && warm, up }),
    dispose() {
      up = false;
      free();
      nodes?.glass.dispose();
      delete ctx.coverLights;
    },
  };
};
