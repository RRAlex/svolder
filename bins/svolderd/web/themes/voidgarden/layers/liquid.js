/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The liquid blobs' layer: blobs that rise out of the river in the ground and mirror worlds (layers/liquid-kinds.js picks
// which visits have them and where every drop is; tsl/liquid.js shades them). The cluster is raymarched into a target of its
// own at `SCALE` of the frame, only over its box's place on screen, and laid into the scene by that box with the march's
// own depth. It exists only while the visit shows it, is compiled ahead and is let go when the next visit has none or the
// budget has given up the worlds' effects (`wfx`, read every frame: a cluster that is up then sinks within a second and
// stays off for the rest of the visit; the address's `blobs:` words other than `off` overrule it). The pass is made ahead
// of a visit that will show it (`prepare`), or else after the first moments of the page.
//
// The music: a rising begins on a beat that opens a phrase (where that one finds no place, on a later bar), the bass pulls the drops together, a snare splits them, a kick
// swells them and a drop throws them up. Nothing starts without beat events; Still, pause and mute hold it.
// A still (a frame drawn `whole`) shows one moment of a rising that its time picks, so it is the same picture every time.
//
// The place: beside the centre piece on screen and inside the frame at the ages looked at, each through the camera the
// flight line will have turned by then; over the river's water from the start to the near end of its path, the body clear
// of the banks (smaller where the river is narrow, and a drop that would run into a bank is drawn in); in the mirror world
// also on the side of the fold that is shown as drawn. A rising with no such place waits, and so does one in a flight that is
// gathering way. One that begins in a fast flight stands nearer the camera and lives faster (`hasteOf`): it is thrown up and gone
// again sooner. A cluster that is up rides along (`ride`): it slides over the water, out from the centre piece and in from the
// picture's side or a bank, and further out when the camera climbs, since a fast flight sways more than can be foreseen.
//
// With the visit's other effects: in a city (`ctx.cityGap`) the whole path is clear of the towers, the drops are drawn in
// where one is near, and a cluster that a faster flight brings to a tower goes under before it. Nothing rises while the
// ground is molten or a melt waits for its bar line (`ctx.melt`): a cluster that is up goes under, and the melt begins
// after it.
//
// The cost: hits add up to a bounded split, and the drops are drawn in towards the core as far as it takes to keep the
// march box's place on screen under `HELD` of the picture.
//
//   SCALE                              the march target's share of the drawing buffer, per tier
//   liquidLayer(ctx, { asked })        the layer factory; `asked` the debug word (`on`, `off` or a finish)
//   state                              `{ shown, close, made, count, age, episode, warmed, built, finish, form }`; unlisted:
//                                      `uniforms` (the pass's, or null) and `read()` (what the march target holds:
//                                      `{ covered, sum, peak }`)

import { ASKED } from '../debug.js';
import { afterCompiles } from '../gpu.js';
import { FORMS as FOLD_FORMS, foldPoint } from '../tsl/mirror.js';
import { createLiquidMaterials } from '../tsl/liquid.js';
import { turnedOf } from '../tsl/upright.js';
import { frameLevel } from './marks.js';
import { WATER_LEVEL } from './land.js';
import { shading } from './sky.js';
import {
  FINISHES, LIQUID, episodeOf, hit, leadOf, marginOf, pickLiquid, riseOf, ripplesOf, settle, shapeOf,
} from './liquid-kinds.js';

export const SCALE = Object.freeze({ webgpu: 0.6, webgl2: 0.5 });
const STEPS = Object.freeze({ webgpu: 44, webgl2: 30 });
/** The live frames drawn, or the seconds gone, before the first build of the pass, so the first load compiles nothing of it. */
const AHEAD_FRAMES = 40;
const AHEAD_S = 2;
/** The springs' stiffness (1 over the seconds to the peak) and each hit's push: a snare's split peaks near 0.9, a kick's
 * swell near 1. */
const SPLIT = { w: 4.5, push: 10, most: 2 };
const SQUEEZE = { w: 12, push: 32, most: 2 };
/** The most of the picture the march box's rectangle takes. */
const HELD = 0.48;
/** The moments of a rising at which its path is looked at for water (the start and the near end among them). */
const LOOKS = 9;
/** The moments of a rising a still may show. */
const MOMENTS = 4;
/** The ages of a rising at which its place on screen is looked at, seconds. */
const SEEN = Object.freeze([1.5, 3, 5, 8, 11, 14]);
/** The sizes a cluster is tried at, as shares of the visit's own: a narrow river takes a smaller one. */
const SIZES = Object.freeze([1, 0.8, 0.65, 0.55]);
/** The beats of a bar. */
const BAR = 4;
/** The steps a drop's way out is looked at for the bank. */
const BANK_STEPS = 5;
/** The room the path keeps over the centre piece's disc (half heights): the camera is only foreseen roughly. */
const SPARE = 0.15;
/** How far the drops stand out from the foot, in the cluster's sizes: kept off the centre piece's disc. */
const REACH = 1.8;
/** A drop is drawn in before it comes within this share of the centre piece's size of it. */
const NEARLY = 1.2;
/** How far ahead the camera looks along the flight line (motion.js). */
const AIM = 34;
/** A centre piece grows in over a visit's first seconds: until then it is given the room of at least this size. */
const HERO_LEAST = 4.5;
const GROWS_S = 3;
/** The room of a place that is behind the camera or folded away: never taken. */
const HIDDEN = -9;
/** Where a rising may begin and end, ahead of the camera: from the far distance to the near one, else further out; the last
 * only for a camera at least `HIGH` over the river, which sees nothing nearer. */
const PATHS = Object.freeze([[LIQUID.far, LIQUID.near], [LIQUID.far, 27], [LIQUID.far, 34], [48, 42]].map(Object.freeze));
/** The furthest end any path has. */
const FURTHEST = Math.max(...PATHS.map(([far]) => far));
const HIGH = 8;
/** How long a cluster that gives way (to the budget, a melt or a tower) takes to go under. */
const SINK_S = 1;
/** The room between the foot and the nearest tower, in the cluster's sizes: along the path of a rising that begins, and
 * what the body itself needs (nearer than that it goes under). */
const TOWER_ROOM = 2.4;
const TOWER_LEAST = 1.5;
/** A cluster that is up looks this far ahead for the centre piece, seconds; its body's reach on screen, in its size. */
const CROSS_AHEAD_S = 0.6;
const BODY = 1.1;
/** The steps a path is looked at for towers, units; how far ahead in time a cluster that is up looks. */
const TOWER_STEP = 3;
const TOWER_AHEAD_S = 1.3;
/** The flight may speed up on the way: a path is looked at for towers this much further than its speed now takes it. */
const FASTER = 2;
/** The flight's speed (units a second) from which a rising lives faster, in line with it, and the most it does: it is still up for
 * longer than `LEAST_S`. */
const HASTE = Object.freeze({ from: 24, most: 1.7 });
const hasteOf = (speed) => Math.min(HASTE.most, Math.max(1, speed / HASTE.from));
/** In a fast flight: the paths, near the camera, where the centre piece leaves more room beside it; how many of the
 * ages `SEEN` and of the moments `LOOKS` (water) are looked at beforehand, the rest is `ride`'s; and the room a path
 * keeps over the centre piece's disc, less than `SPARE`, so that more risings find a place. */
const RUSH_PATHS = Object.freeze([[26, 17], [LIQUID.far, LIQUID.near], [LIQUID.far, 27], [20, 14]].map(Object.freeze));
const RUSH_SEEN = 4;
const RUSH_LOOKS = 7;
const RUSH_SPARE = 0.08;
/** The flight holds its pace while its speed is within this share of the eased one (or this many units a second) and it climbs or
 * dives no faster than `climb`, units a second. */
const PACE = Object.freeze({ share: 0.12, least: 0.5, climb: 4 });
/** How a cluster that is up slides over the water: units a second to the side and away from the camera at most, how fast it
 * takes to a new way (per second), and the height on screen its underside keeps over. */
const RIDE = Object.freeze({ side: 9, away: 12, rate: 5, low: -0.85 });
/** A cluster further up or down the picture than this has left it (half heights). */
const TALL = 0.95;
/** Where in the picture the cluster gives way, half widths of it from its middle, and how much nearer the middle the path of
 * a rising that begins stays: the camera is only foreseen roughly. */
const SIDE = 0.8;
const SIDE_ROOM = 0.15;
/** A camera turned further than this from the flight line (a spiral, an orbit), radians, comes home soon: nothing rises in its
 * picture; nor in that of one that looks up further than `TILTED`: the water is at its lower edge. */
const TURNED = 0.8;
const TILTED = 0.17;
/** A scene that may change sooner than this, seconds, starts no rising: it would be cut off before it is seen. */
const LEAST_S = 8;
/** How long the cluster stays clear of a fade before it starts (the next rising, seconds after the last ended). */
const REST_S = 1.5;

export const liquidLayer = (ctx, { asked = ASKED?.blobs ?? null } = {}) => {
  const { T, S, gpu } = ctx;
  const tier = gpu.tier === 'webgpu' ? 'webgpu' : 'webgl2';
  const group = new T.Group();
  const size = new T.Vector2();
  const box = new T.Box3();
  const probe = new T.Vector3();
  const corner = new T.Vector3();
  const future = new T.PerspectiveCamera();
  const turn = new T.Quaternion();
  const UP = new T.Vector3(0, 1, 0);
  const BACK = new T.Vector3(0, 0, 1);
  const plain = new T.PerspectiveCamera();
  const roll = new T.Vector3(1, 0, 1); // the camera's turn about its own view (tsl/upright.js)
  const clearColour = new T.Color();
  const balls = new Float32Array(LIQUID.most * 4);
  const rings = new Float32Array(16);
  const shape = {
    age: 0, t: 0, bass: 0, split: 0, squeeze: 0, lift: -1,
  };
  let made = null;
  let pick = pickLiquid(0, 'ground', false, tier);
  let wants = false;
  let shed = false; // the budget gave the effects up in this visit
  let sink = 0;
  let under = false; // the cluster that is up gives way to a melt or a tower
  let ahead = false; // a visit made ahead shows them
  let frames = 0;
  let since = null; // the scene time of the first update
  let born = null; // and of the visit's first
  let young = false; // the centre piece may still be growing in
  let age = -1; // of the rising on show; -1: none
  let n = 0; // the rising's number
  let rest = 0;
  let waiting = false; // a phrase passed with no place: every bar tries until one is found
  const split = { x: 0, v: 0 };
  const squeeze = { x: 0, v: 0 };
  let liftAge = -1;
  let level = 0;
  let clock = 0; // the drops' own motion: it stands still with the music and under Still
  let count = 0;
  const ep = {};
  let lastZ = null; // the camera's z at the last live step
  let lastY = 0;
  let climb = 0; // how fast the camera goes up, units a second (eased)
  let speed = 0; // how fast the flight goes on, units a second (eased)
  let steady = true; // whether the flight holds its pace
  let slide = 0; // how fast the cluster that is up slides out from the river's middle, units a second
  let haste = 1; // how many seconds of its life the rising on show, or the one a place is looked for, lives in one
  const state = {
    shown: false, close: false, made: 0, count: 0, age: -1, episode: 0, warmed: 0, built: false, finish: 'chrome', form: 0,
  };

  Object.defineProperty(state, 'uniforms', { get: () => made?.m.uniforms ?? null });
  Object.defineProperty(state, 'read', {
    value: async () => {
      if (!made) return { covered: 0, sum: [0, 0, 0], peak: 0 };
      const { target } = made;
      const data = await gpu.renderer.readRenderTargetPixelsAsync(target, 0, 0, target.width, target.height);
      let covered = 0;
      let peak = 0; // the highest colour channel, as a half float's bits (they order as the values do, none being negative)
      const sum = [0, 0, 0];
      // four values a pixel (a row's padding, where the API adds one, is zeros)
      for (let i = 0; i + 3 < data.length; i += 4) {
        if (data[i + 3] === 0) continue;
        covered++;
        for (let c = 0; c < 3; c++) {
          sum[c] += data[i + c];
          peak = Math.max(peak, data[i + c]);
        }
      }
      return { covered, sum, peak: T.DataUtils.fromHalfFloat(peak) };
    },
  });
  ctx.liquid = state; // what the checks read

  const forced = () => asked !== null && asked !== 'off';

  function drop() {
    if (!made) return;
    const rec = made;
    made = null;
    state.built = false;
    group.remove(rec.blit, rec.sheet);
    // a compile still in the line reads the materials and makes the target's textures: they go after it
    const free = () => {
      rec.march.geometry.dispose();
      rec.sheet.geometry.dispose();
      rec.m.march.dispose();
      rec.m.blit.dispose();
      rec.m.rings.dispose();
      rec.target.depthTexture.dispose();
      rec.target.dispose();
    };
    if (gpu.renderer) afterCompiles(gpu.renderer, free);
    else free();
  }

  function make(whole) {
    const sh = ctx.shading ?? shading(ctx);
    const target = new T.RenderTarget(1, 1, { type: T.HalfFloatType });
    target.depthTexture = new T.DepthTexture(1, 1);
    const m = createLiquidMaterials({
      T, S, lib: ctx.lib, sh, u: ctx.u, balls: LIQUID.most,
      steps: STEPS[tier], colour: target.texture, depth: target.depthTexture,
    });
    const cube = new T.BoxGeometry(1, 1, 1);
    const march = new T.Mesh(cube, m.march);
    march.frustumCulled = false;
    const own = new T.Scene();
    own.add(march);
    const blit = new T.Mesh(cube, m.blit);
    blit.frustumCulled = false;
    blit.renderOrder = 3;
    const flat = new T.PlaneGeometry(1, 1);
    flat.rotateX(-Math.PI / 2);
    const sheet = new T.Mesh(flat, m.rings);
    sheet.frustumCulled = false;
    sheet.renderOrder = 2;
    sheet.scale.set(44, 1, 44);
    for (const mesh of [march, blit]) mesh.scale.setScalar(0);
    sheet.scale.setScalar(0);
    const rec = {
      m, march, own, blit, sheet, target, on: false, warmed: false, add: null,
    };
    made = rec;
    count++;
    state.made = count;
    const add = () => {
      if (made !== rec || rec.warmed) return;
      group.add(sheet, blit);
      rec.warmed = true;
      state.warmed++;
    };
    rec.add = add;
    if (whole || !gpu.compile) {
      add();
      return;
    }
    // compiled out of the scene, so no frame waits for it; then added with nothing to draw until it has a rising
    const stage = new T.Scene();
    stage.add(sheet.clone(), blit.clone());
    // both join the compile line at once, so what waits for the line (`drop`) waits for both
    Promise.all([gpu.compile(own, ctx.camera), gpu.compile(stage, ctx.camera)]).then(add, add);
  }

  /** Draw the cluster into its own target (its box's place on screen only), at the frame's share `SCALE`. */
  function draw() {
    const { renderer } = gpu;
    renderer.getDrawingBufferSize(size);
    const w = Math.max(1, Math.round(size.x * SCALE[tier]));
    const h = Math.max(1, Math.round(size.y * SCALE[tier]));
    if (made.target.width !== w || made.target.height !== h) made.target.setSize(w, h);
    made.m.uniforms.pix.value.set(1 / w, 1 / h);
    made.m.uniforms.px.value = 2 / (ctx.camera.projectionMatrix.elements[5] * h);
    renderer.getClearColor(clearColour);
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(made.target);
    renderer.render(made.own, ctx.camera);
    renderer.setRenderTarget(null);
    renderer.setClearColor(clearColour, alpha);
  }

  function place(mesh, lo, hi) {
    mesh.position.set((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, (lo.z + hi.z) / 2);
    mesh.scale.set(hi.x - lo.x, hi.y - lo.y, hi.z - lo.z);
    mesh.updateMatrixWorld();
  }

  function off() {
    state.count = 0;
    if (!made) return;
    made.on = false;
    made.march.scale.setScalar(0);
    made.blit.scale.setScalar(0);
    made.sheet.scale.setScalar(0);
  }

  const place0 = {
    side: 1, branch: 1, offset: 4, low: 1, far: LIQUID.far, near: LIQUID.near, size: pick.size,
  }; // where the rising on show stands
  const eye = new T.Vector3();
  const folded = {
    x: 0, y: 0, dist: 0, refl: 0, line: 0, read: 0,
  };

  /** The place of the cluster's foot at `lead` ahead of the camera: beside the branch of the river picked. */
  function footOf(camera, lead, at, out) {
    const mirror = ctx.land?.mirror;
    const z = camera.position.z - lead;
    const x = mirror ? mirror.riverX(z) + at.branch * mirror.riverS(z) : 0;
    return out.set(x + at.side * at.offset, 0, z);
  }

  /** Whether the fold of form `which` shows the point at `x`, `y` (0 to 1, y down) as it was drawn. */
  function unfolded(folds, which, x, y) {
    const form = FOLD_FORMS[Math.round(which)] ?? FOLD_FORMS[0];
    if (form === 'kaleido') return false;
    foldPoint(form, x, y, folds.h.value, folds.roll.value, folds.aspect.value, folds.turn.value, folded);
    return !folded.refl;
  }

  /** Whether the mirror world shows the point `p` (in clip units) as it was drawn: its own half, or slice. It reads the
   * mirror's own uniforms (worlds/mirror.js), since the post hook on the world may be the atmosphere's around it. */
  function kept(p) {
    const folds = ctx.world?.kind === 'mirror' ? ctx.world.folds : null;
    if (!folds) return true;
    const x = (p.x + 1) / 2;
    const y = (1 - p.y) / 2;
    return unfolded(folds, folds.formA.value, x, y) && (!(folds.blend.value > 0) || unfolded(folds, folds.formB.value, x, y));
  }

  /** Whether the bank leaves the body room where the foot stands at `eye`: no ground round it up to its underside. */
  function clearOfBanks(mirror, S, H) {
    const most = Math.max(WATER_LEVEL, H - S * 1.3);
    return mirror.height(eye.x - S, eye.z) <= most && mirror.height(eye.x + S, eye.z) <= most
      && mirror.height(eye.x, eye.z - S) <= most && mirror.height(eye.x, eye.z + S) <= most;
  }

  /** Whether the foot of a cluster standing at `at` is over the river's water, its body clear of the banks: all along the
   * path of a rising that begins now (the flight carries the camera on at `speed`), or at the one moment `moment` (a
   * still's). */
  function overWater(camera, at, moment) {
    const mirror = ctx.land?.mirror;
    if (!mirror?.height) return true;
    const one = moment >= 0;
    const looks = haste > 1 ? RUSH_LOOKS : LOOKS;
    for (let i = 0; i < (one ? 1 : looks); i++) {
      const age = one ? moment : (LIQUID.life * i) / (LOOKS - 1);
      footOf(camera, leadOf(age, at.near, at.far) + (one ? 0 : (speed * age) / haste), at, eye);
      if (mirror.height(eye.x, eye.z) >= WATER_LEVEL) return false;
      // the body is down at both ends of its life
      if ((one || (age >= LIQUID.up && age <= LIQUID.life - LIQUID.down))
        && !clearOfBanks(mirror, at.size, at.size * 2.2 * at.low)) return false;
    }
    return true;
  }

  /** The flight line at `z`: how far it turns to the side (the camera looks `AIM` along it). */
  const heading = (line, z) => Math.atan2(line(z - AIM) - line(z), AIM);
  const lineOf = () => ctx.terrain?.flightX ?? ctx.terrain?.riverX;

  /** The camera as it will be `s` seconds on: carried on along the flight and turned as the flight line turns; a climb or a dive goes on
   * for a moment. */
  function later(camera, s) {
    const line = lineOf();
    if (!line || s <= 0) return camera;
    const z = camera.position.z;
    const on = speed * s;
    future.matrixWorld.copy(camera.matrixWorld);
    future.projectionMatrix.copy(camera.projectionMatrix);
    future.position.set(camera.position.x + line(z - on) - line(z), camera.position.y + climb * Math.min(s, CROSS_AHEAD_S), z - on);
    future.quaternion.copy(camera.quaternion).premultiply(turn.setFromAxisAngle(UP, heading(line, z) - heading(line, z - on)));
    future.updateMatrixWorld();
    return future;
  }

  /** The camera without its turn about its own view: in that level picture the cluster is placed and slid (a turn keeps every
   * distance on the screen, only the picture's edges are elsewhere). */
  function levelled(camera) {
    turnedOf(camera, roll);
    if (roll.y === 0 && roll.x === 1) return camera;
    plain.projectionMatrix.copy(camera.projectionMatrix);
    plain.position.copy(camera.position);
    plain.quaternion.copy(camera.quaternion).multiply(turn.setFromAxisAngle(BACK, -Math.atan2(roll.y, roll.x)));
    plain.updateMatrixWorld();
    return plain;
  }

  /** Whether the camera looks off to the side of the flight line, back along it, or up from the water. */
  function turned(camera) {
    const e = camera.matrixWorld.elements;
    const line = lineOf();
    const off = Math.atan2(e[8], e[10]) + (line ? heading(line, camera.position.z) : 0);
    return Math.cos(off) < Math.cos(TURNED) || -e[9] > Math.sin(TILTED);
  }

  /** Whether the ground melts now or a melt waits for its bar line: nothing rises then. */
  const melts = () => ctx.melt?.lifting === true || ctx.melt?.coming === true || ctx.coverLights?.up === true || ctx.zoomFalls === true; // none rises in the endless zoom

  /** Whether the foot of a cluster at `at` keeps `room` from the city's towers from `lead` ahead of the camera to `far`
   * units further on. */
  function clearOfTowers(camera, at, lead, far, room) {
    if (ctx.city !== true || !ctx.cityGap) return true;
    for (let d = 0; ; d += TOWER_STEP) {
      footOf(camera, lead + Math.min(d, far), at, eye);
      if (ctx.cityGap(eye.x, eye.z) < room) return false;
      if (d >= far) return true;
    }
  }

  /** Whether the scene may change before a rising that begins now has been seen. */
  function endsSoon(frame) {
    const bars = frame.vj?.sceneLeft ?? null;
    return bars !== null && (bars * 60 * BAR) / Math.max(frame.director?.bpm || 120, 30) < LEAST_S;
  }

  /** Whether a rising may begin now, and where (`place0`): the flight holds its pace, the centre piece stands, and a place fits
   * that is good from its first moment. */
  function finds(frame) {
    haste = hasteOf(speed);
    const { camera } = frame;
    return steady && !young && !endsSoon(frame) && !turned(camera) && takePlace(levelled(camera)) && !leaves(camera, 0) && !crosses(camera, 0);
  }

  /** Whether no tower stands in the path of a rising at `at` that begins now, or (a still) at its one `moment`. */
  function freePath(camera, at, moment) {
    const room = at.size * TOWER_ROOM;
    if (moment >= 0) return clearOfTowers(camera, at, leadOf(moment, at.near, at.far), 0, room);
    return clearOfTowers(camera, at, at.far, Math.max(0, (speed * FASTER * LIQUID.life) / haste - (at.far - at.near)), room);
  }

  const disc = { x: 0, y: 0, r: -1 };

  /** The centre piece's place on screen and its radius in half heights (negative: none in sight). A still has no moment to
   * give way in: there (`whole`) a near centre piece is never counted smaller than its body. */
  function discOf(camera, whole = false) {
    const hero = ctx.hero?.at;
    disc.r = -1;
    if (!(hero?.size > 0.01)) return disc;
    eye.set(hero.x, hero.y, hero.z);
    const d = eye.distanceTo(camera.position);
    eye.project(camera);
    if (eye.z >= 1) return disc;
    disc.x = eye.x;
    disc.y = eye.y;
    // with the rings and halo round it; a wide kind is not all body
    const body = (Math.max(hero.size, young ? HERO_LEAST : 0) * camera.projectionMatrix.elements[5]) / d;
    disc.r = Math.max(whole ? body : 0, Math.min(0.45, body * 1.5));
    return disc;
  }

  /** Whether the cluster at `place0`, `at` seconds old, is at the picture's edge, or behind it, through `camera`. */
  function strays(camera, at) {
    footOf(camera, leadOf(at, place0.near, place0.far), place0, eye);
    eye.y = place0.size * 2.2 * place0.low;
    eye.project(camera);
    return eye.z >= 1 || Math.abs(eye.x) > SIDE || Math.abs(eye.y) > TALL;
  }

  /** Whether that cluster is at the picture's edge now, or will be in a moment. */
  const leaves = (camera, at) => strays(camera, at) || strays(later(camera, CROSS_AHEAD_S), at);

  /** Slide the cluster that is up over the water, by where it will be on screen in a moment: out when the centre piece comes near,
   * in when the picture's side or a bank does, away from the camera when the picture's lower edge does. */
  function ride(camera, dt) {
    const e = camera.projectionMatrix.elements;
    const { x: hx, y: hy, r } = discOf(camera);
    const S = place0.size;
    const H = S * 2.2 * place0.low;
    const view = later(camera, CROSS_AHEAD_S);
    const lead = leadOf(age + CROSS_AHEAD_S * haste, place0.near, place0.far);
    footOf(view, lead, place0, eye);
    const mirror = ctx.land?.mirror;
    const banked = Boolean(mirror?.height) && (mirror.height(eye.x, eye.z) >= WATER_LEVEL || !clearOfBanks(mirror, S, H));
    probe.set(eye.x, H - S * 1.1, eye.z).project(view);
    if (probe.z < 1 && probe.y < RIDE.low) {
      const on = Math.min(1, (RIDE.low - probe.y) * 6) * RIDE.away * dt;
      place0.far += on;
      place0.near += on;
    }
    eye.y = H;
    const d = eye.distanceTo(view.position);
    const unit = e[0] / d; // what a unit to the side is on screen, in half widths
    eye.project(view);
    let want = 0;
    if (eye.z < 1) {
      // how far out the centre piece keeps it, and how far it is out (half widths)
      const keep = r < 0 ? -1 : Math.sqrt(Math.max(0, (r + (S * REACH * e[5]) / d + SPARE) ** 2 - (eye.y - hy) ** 2)) * (e[0] / e[5]);
      const out = place0.side * (eye.x - (r < 0 ? 0 : hx));
      // (a picture on edge is only as wide as it was tall)
      const over = place0.side * eye.x - (Math.min(SIDE, (SIDE * e[0]) / (e[5] * Math.max(Math.abs(roll.y), 1e-3))) - SIDE_ROOM);
      state.close = r >= 0 && out < keep + 0.3; // the centre piece gives way then
      if (over > 0) want = (-over * 2) / unit;
      else if (out < keep) want = ((keep - out) * 2) / unit;
      if (banked && want <= 0) want = Math.min(want, (Math.min(0, keep - out) * 2) / unit);
    }
    if (want > 0) {
      // out only while there is water, and never toward a tower
      Object.assign(trial, place0);
      trial.offset += 1;
      footOf(camera, leadOf(age, trial.near, trial.far), trial, eye);
      if (ctx.city === true || (mirror?.height && (mirror.height(eye.x, eye.z) >= WATER_LEVEL || !clearOfBanks(mirror, S, H)))) want = 0;
    }
    want = Math.max(-RIDE.side, Math.min(RIDE.side, want));
    slide += (want - slide) * Math.min(1, dt * RIDE.rate);
    place0.offset = Math.max(1, place0.offset + slide * dt);
  }

  /** Whether the body of the cluster at `place0`, `at` seconds old, comes to the centre piece's in a moment, on screen. */
  function crosses(camera, at) {
    const hero = ctx.hero?.at;
    if (!(hero?.size > 0.01)) return false;
    const e = camera.projectionMatrix.elements;
    eye.set(hero.x, hero.y, hero.z);
    const body = (hero.size * e[5]) / eye.distanceTo(camera.position);
    eye.project(camera);
    if (eye.z >= 1) return false;
    const { x, y } = eye;
    const view = later(camera, CROSS_AHEAD_S);
    footOf(view, leadOf(at + CROSS_AHEAD_S * haste, place0.near, place0.far), place0, eye);
    eye.y = place0.size * 2.2 * place0.low;
    const reach = (place0.size * BODY * e[5]) / eye.distanceTo(view.position);
    eye.project(view);
    return eye.z < 1 && Math.hypot((eye.x - x) * (e[5] / e[0]), eye.y - y) < body + reach;
  }

  /** How far the drop `i` may stand out (a share of its way from the core) before it comes to the centre piece's body on
   * the screen of `camera`. */
  function heroPull(camera, i) {
    const hero = ctx.hero?.at;
    const { x, y, r } = discOf(camera);
    const e = camera.projectionMatrix.elements;
    if (r < 0 || balls[i * 4 + 3] <= 0.01) return 1;
    eye.set(hero.x, hero.y, hero.z);
    const body = (NEARLY * hero.size * e[5]) / eye.distanceTo(camera.position);
    const clear = (p) => {
      eye.set(foot.x + balls[i * 4] * p, balls[1] + (balls[i * 4 + 1] - balls[1]) * p, foot.z + balls[i * 4 + 2] * p);
      const d = eye.distanceTo(camera.position);
      eye.project(camera);
      return eye.z >= 1 || Math.hypot((eye.x - x) * (e[5] / e[0]), eye.y - y) >= body + (balls[i * 4 + 3] * e[5]) / d;
    };
    if (clear(1) || !clear(0)) return 1; // a core at the disc is not helped by drawing the drops in
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 6; k++) {
      const mid = (lo + hi) / 2;
      if (clear(mid)) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  /** How clear of the centre piece and inside the frame a cluster standing at `at` is, over the ages `SEEN` of a rising
   * that begins now (each through the camera of its time) or at the one moment `moment` (a still's): the smallest margin,
   * in half heights of the picture; negative: the frame's edge is near. `HIDDEN`: it would leave the picture, be folded
   * away or meet the centre piece. */
  function roomFor(camera, at, moment) {
    const e = camera.projectionMatrix.elements;
    const aspect = e[5] / e[0];
    const S = at.size;
    const H = S * 2.2 * at.low;
    // the centre piece flies with the camera: its place on screen stays
    const one = moment >= 0;
    const { x: hx, y: hy, r: hr } = discOf(camera, one);
    let room = 9;
    const looks = haste > 1 ? RUSH_SEEN : SEEN.length;
    const spare = haste > 1 ? RUSH_SPARE : SPARE; // (a cluster that is up keeps `SPARE`: `ride`)
    for (let i = 0; i < (one ? 1 : looks); i++) {
      const age = one ? moment : SEEN[i];
      const view = one ? camera : later(camera, age / haste);
      footOf(view, leadOf(age, at.near, at.far), at, eye);
      eye.y = H;
      const d = eye.distanceTo(view.position);
      eye.project(view);
      if (eye.z >= 1 || Math.abs(eye.x) > 0.95 || Math.abs(eye.y) > 0.95 || !kept(eye)) return HIDDEN;
      const x = eye.x;
      const y = eye.y;
      room = Math.min(room, (one ? 0.85 : SIDE - SIDE_ROOM) - Math.abs(x), 0.8 - y);
      footOf(view, leadOf(age, at.near, at.far), at, eye);
      eye.y = H - S * 1.1; // the body's underside: the frame must not cut it
      eye.project(view);
      room = Math.min(room, eye.y + 0.98);
      if (hr >= 0) {
        // the body and the neck under it, against the centre piece's disc
        const vx = (x - eye.x) * aspect;
        const vy = y - eye.y;
        const along = Math.min(1, Math.max(-1, ((hx - eye.x) * aspect * vx + (hy - eye.y) * vy) / Math.max(vx * vx + vy * vy, 1e-6)));
        const gap = Math.hypot((hx - eye.x) * aspect - vx * along, hy - eye.y - vy * along) - hr - (S * REACH * e[5]) / d;
        if (gap < (one ? 0 : spare)) return HIDDEN;
        room = Math.min(room, gap);
      }
    }
    return room;
  }

  const trial = { ...place0 };

  /** Pick where the next rising stands, into `place0`: the visit's own side first, then the other, then further out,
   * (mirror) lower and smaller. `moment` is the age a still shows (negative: a live rising, the whole path). -> whether it fits, on
   * water and clear of the banks and the city's towers; `anyway` keeps the best such try that is in the picture and clear
   * of the centre piece when none fits. */
  function takePlace(camera, anyway = false, moment = -1) {
    const mirror = ctx.land?.mirror;
    const z = camera.position.z - LIQUID.near;
    // the branch of the river (where it forks) nearer the flight's own place
    trial.branch = 1;
    if (mirror && Math.abs(mirror.riverX(z) - mirror.riverS(z) - camera.position.x)
      < Math.abs(mirror.riverX(z) + mirror.riverS(z) - camera.position.x)) trial.branch = -1;
    const wide = Math.max(pick.offset, (mirror?.params?.ter?.[3] ?? 6) * 1.6); // on the river's basin
    const lows = ctx.world?.kind === 'mirror' ? 3 : 1;
    const paths = haste > 1 && moment < 0 ? RUSH_PATHS : PATHS;
    // a camera that looks down from high up cuts a near end off: it ends further out then
    const ways = paths === PATHS && camera.position.y <= HIGH ? PATHS.length - 1 : paths.length;
    let best = -Infinity;
    let found = false;
    for (let z0 = 0; z0 < SIZES.length; z0++) for (let l = 0; l < lows; l++) {
      trial.size = pick.size * SIZES[z0];
      trial.low = 1 - l * 0.22;
      for (let o = 0; o < 4; o++) {
        trial.offset = pick.offset + ((wide - pick.offset) * o) / 3;
        for (let s = 0; s < 2; s++) {
          trial.side = s ? -pick.side : pick.side;
          for (let k = 0; k < ways; k++) {
            [trial.far, trial.near] = paths[k];
            const room = roomFor(camera, trial, moment);
            // the land is looked at only for a try that would be taken
            if (room > best && (room >= 0 || (anyway && room > HIDDEN)) && overWater(camera, trial, moment)
              && freePath(camera, trial, moment)) {
              Object.assign(place0, trial);
              best = room;
              found = true;
              if (room >= 0) return true;
            }
          }
        }
      }
    }
    return anyway && found;
  }

  /** The screen rectangle of the box `b` as a share of the picture, the parts outside it counted too: it grows with the box
   * without a flat stretch, so what is solved from it never jumps. */
  function shareOf(camera, b) {
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z);
      // a corner at or behind the camera: the rectangle is the whole picture
      if (probe.copy(corner).applyMatrix4(camera.matrixWorldInverse).z > -camera.near) return 1;
      corner.project(camera);
      x0 = Math.min(x0, corner.x);
      x1 = Math.max(x1, corner.x);
      y0 = Math.min(y0, corner.y);
      y1 = Math.max(y1, corner.y);
    }
    return ((x1 - x0) * (y1 - y0)) / 4;
  }

  /** The box round the `used` balls at the foot, the drops drawn in towards the core to `pull` of their way (the drip
   * and the neck stay), written into the march's balls. -> how many are lit. */
  function fill(u, used, pull, k) {
    box.makeEmpty();
    let live = 0;
    for (let i = 0; i < LIQUID.most; i++) {
      const r = balls[i * 4 + 3] * (1 - sink);
      const slot = u.balls.array[i];
      if (i >= used || r <= 0.01) {
        slot.set(0, -999, 0, 0);
        continue;
      }
      const at = i < LIQUID.fixed ? 1 : Math.min(pull, banks[i]);
      slot.set(balls[0] + (balls[i * 4] - balls[0]) * at + foot.x,
        balls[1] + (balls[i * 4 + 1] - balls[1]) * at - sink * sink * pick.size * 5,
        balls[2] + (balls[i * 4 + 2] - balls[2]) * at + foot.z, r);
      box.expandByPoint(corner.set(slot.x - r, slot.y - r, slot.z - r));
      box.expandByPoint(corner.set(slot.x + r, slot.y + r, slot.z + r));
      live++;
    }
    box.expandByScalar(marginOf(k, shape.bass));
    // the river's surface cuts what is still under it
    box.min.y = Math.max(box.min.y, -0.05);
    return live;
  }

  /** How far the drops may stand out (a share of their way) so that none reaches a tower `gap` from the foot. */
  function pullIn(used, gap) {
    let pull = 1;
    for (let i = LIQUID.fixed; i < used; i++) {
      const out = Math.hypot(balls[i * 4], balls[i * 4 + 2]);
      if (out > 1e-3) pull = Math.min(pull, Math.max(0, gap - balls[i * 4 + 3] - 0.3) / out);
    }
    return pull;
  }

  /** How far the drop `i` may stand out (a share of its way from the foot) before the bank cuts it. */
  function bankPull(i) {
    const mirror = ctx.land?.mirror;
    const [x, y, z, r] = [balls[i * 4], balls[i * 4 + 1], balls[i * 4 + 2], balls[i * 4 + 3]];
    const out = Math.hypot(x, z);
    if (!mirror?.height || r <= 0.01 || out < 1e-3) return 1;
    // how far above the ground the drop is, `p` of the way out from the core; over water it is free
    const over = (p) => {
      const h = mirror.height(foot.x + x * p, foot.z + z * p);
      return h < WATER_LEVEL ? 1 : balls[1] + (y - balls[1]) * p - r * 0.8 - h;
    };
    if (over(0) <= 0) return 0;
    for (let s = 1; s <= BANK_STEPS; s++) {
      if (over(s / BANK_STEPS) > 0) continue;
      // the last clear step of the way, narrowed by halving
      let lo = (s - 1) / BANK_STEPS;
      let hi = s / BANK_STEPS;
      for (let k = 0; k < 5; k++) {
        const mid = (lo + hi) / 2;
        if (over(mid) > 0) lo = mid;
        else hi = mid;
      }
      return lo;
    }
    return 1;
  }

  const foot = new T.Vector3();
  const banks = new Float32Array(LIQUID.most); // each drop's `bankPull`
  let sized = pick; // the visit's pick at the size of the rising's place
  const spot0 = new T.Vector3(); // where the rising on show came up, in the world
  const left = [0, 0];

  function begin(camera, at) {
    footOf(camera, leadOf(0, place0.near, place0.far), place0, spot0);
    sized = { ...pick, size: place0.size };
    age = at;
    slide = 0;
    if (!under) sink = 0;
  }

  /** The blobs' pass for a visit of `kind` and `seed` that is being made ahead: made and compiled now if it shows them. */
  function prepare(kind, seed) {
    ahead = kind != null && asked !== 'off' && (kind === 'ground' || kind === 'mirror')
      && (forced() || pickLiquid(seed, kind, true, tier).shown);
    if (ahead && !made && !shed && gpu.compile) make(false);
  }

  // the world runtime asks the atmosphere's record for the next visit (worlds/index.js `prepare`): the pass for it is
  // made ahead on the same call. The record is made by a later layer's factory, so it is wrapped at the first build.
  let wrapped = false;
  function hookAtmo() {
    const atmo = ctx.atmo;
    const prepareAtmo = atmo?.prepare;
    if (wrapped || !prepareAtmo) return;
    wrapped = true;
    atmo.prepare = (kind, seed, frame, place, ...rest) => {
      prepare(place ? null : kind, seed); // none on a drawn place
      return prepareAtmo(kind, seed, frame, place, ...rest);
    };
  }

  return {
    name: 'liquid',
    group: null,
    object: group,
    state,
    prepare,
    build(seed) {
      hookAtmo();
      const kind = ctx.world?.kind ?? 'ground';
      const river = ctx.land?.mirror?.params?.form;
      pick = pickLiquid(seed, kind, river ? !river.none : true, tier);
      if (forced() && (kind === 'ground' || kind === 'mirror') && !(river?.none)) pick.shown = true;
      if (asked === 'off') pick.shown = false;
      shed = false;
      sink = 0;
      under = false;
      ahead = false;
      wants = pick.shown;
      state.shown = wants;
      age = -1;
      n = 0;
      rest = 0;
      waiting = false;
      lastZ = null;
      climb = 0;
      born = null;
      speed = 0;
      haste = 1;
      steady = true;
      slide = 0;
      split.x = 0;
      split.v = 0;
      squeeze.x = 0;
      squeeze.v = 0;
      liftAge = -1;
      state.age = -1;
      if (!wants) drop();
      else off();
    },
    update(frame) {
      state.shown = wants;
      frames++;
      since ??= frame.t;
      born ??= frame.t;
      young = frame.whole !== true && frame.t - born < GROWS_S;
      const whole = frame.whole === true;
      if (frame.budget?.wfx === false && !forced()) shed = true;
      // a cluster that is up goes under first; else the pass goes at once
      if (shed && (age < 0 || whole || !made)) {
        age = -1;
        drop();
      }
      if (!(wants && !shed) && age < 0) {
        if (made && !(ahead && !shed)) drop();
        else off();
        state.age = -1;
        return;
      }
      if (!made) {
        if (shed || (!whole && frames < AHEAD_FRAMES && !(frames > 3 && frame.t - since >= AHEAD_S))) return;
        make(whole);
      }
      // a still does not wait for the background compile: its draw compiles what is left
      if (whole && !made.warmed) made.add();
      const still = frameLevel(frame) <= 0 || frame.cues?.pause === true || frame.cues?.mute === true;
      const dt = still ? 0 : frame.dt ?? 0;
      clock += dt;
      let time = clock;
      if (shed) sink = Math.min(1, sink + (frame.dt ?? 0) / SINK_S);
      else if (under) sink = Math.min(1, sink + (dt * haste) / SINK_S);
      if (whole) {
        time = frame.t;
        // one moment of a rising, picked by the time
        const period = LIQUID.life + REST_S;
        n = Math.floor(frame.t / period);
        split.x = 0;
        squeeze.x = 0;
        liftAge = -1;
        const span = LIQUID.life - LIQUID.up - LIQUID.down;
        under = false;
        age = -1;
        // where the cluster has no place at that moment, another of the same rising is shown
        for (let k = 0; k < MOMENTS && age < 0 && !melts(); k++) {
          const moment = LIQUID.up + ((frame.t * 0.5 + (k * span) / MOMENTS) % span);
          if (takePlace(frame.camera, forced(), moment)) begin(frame.camera, moment);
        }
      } else {
        if (dt > 0 && lastZ !== null) {
          const now = Math.min(130, Math.max(0, (lastZ - frame.camera.position.z) / dt)); // the flight's top
          steady = Math.abs(now - speed) <= Math.max(PACE.least, speed * PACE.share) && Math.abs(climb) <= PACE.climb;
          speed += (now - speed) * (speed > 0 ? Math.min(1, dt) : 1); // the first one as it is
          climb += (Math.min(20, Math.max(-20, (frame.camera.position.y - lastY) / dt)) - climb) * Math.min(1, dt * 10);
        }
        lastZ = frame.camera.position.z;
        lastY = frame.camera.position.y;
        settle(split, SPLIT.w, dt);
        settle(squeeze, SQUEEZE.w, dt);
        if (liftAge >= 0) liftAge += dt;
        if (liftAge > 3) liftAge = -1;
        if (age >= 0) {
          age += dt * haste;
          if (age >= LIQUID.life) {
            age = -1;
            under = false;
            n++;
            rest = REST_S;
          }
        } else if (rest > 0) rest -= dt;
        // the towers a look for the next rising's place will ask for: as far on as its longest path goes
        if (!shed && ctx.city === true) ctx.cityAhead?.(lastZ - FURTHEST - (speed * FASTER * LIQUID.life) / hasteOf(speed));
        const events = still || shed ? null : frame.events;
        if (events) {
          for (let i = 0; i < events.length; i++) {
            const e = events[i];
            if (e.type === 'beat') {
              // the first rising of a forced look needs no phrase: it waits for a beat only
              if (age < 0 && rest <= 0 && made.warmed
                && (e.beat % LIQUID.phrase === 0 || (waiting && e.beat % BAR === 0) || (forced() && n === 0))
                && !melts()) {
                waiting = !finds(frame);
                if (!waiting) begin(frame.camera, 0);
              }
            } else if (e.type === 'snare') hit(split, SPLIT.push, SPLIT.most);
            else if (e.type === 'kick') hit(squeeze, SQUEEZE.push, SQUEEZE.most);
            else if (((e.type === 'section' && e.section === 'drop') || (e.type === 'vj-part' && e.part === 'drop'))
              && age >= 0 && liftAge < 0) liftAge = 0; // drops already in the air are left to fall
          }
        }
        // held near the camera for the cost's measure
        if (asked === 'near' && made.warmed) {
          const moment = LIQUID.life - LIQUID.down - 0.1;
          if (age >= 0 || (!melts() && takePlace(frame.camera, true, moment))) begin(frame.camera, moment);
        }
        if (age >= 0 && !under) {
          if (asked !== 'near') ride(levelled(frame.camera), dt);
          under = melts() || (asked !== 'near' && (leaves(frame.camera, age) || crosses(frame.camera, age)))
            || !clearOfTowers(frame.camera, place0, leadOf(age, place0.near, place0.far), speed * TOWER_AHEAD_S, place0.size * TOWER_LEAST);
        }
        level += (((ctx.u.to?.blobs ?? ctx.u).bass?.value ?? 0) - level) * Math.min(1, dt * 5);
      }
      state.age = age;
      state.episode = n;
      if (age < 0 || !made.warmed) {
        off();
        return;
      }
      episodeOf(pick, n, ep);
      const finish = FINISHES.indexOf(asked) >= 0 ? FINISHES.indexOf(asked) : ep.finish;
      state.finish = FINISHES[finish];
      state.form = ep.form;
      shape.age = age;
      shape.t = time;
      shape.bass = whole ? 0.25 : Math.min(1, level);
      shape.split = split.x;
      shape.squeeze = squeeze.x;
      shape.lift = liftAge;
      shape.low = place0.low;
      const used = shapeOf(sized, ep, shape, balls);
      footOf(frame.camera, leadOf(age, place0.near, place0.far), place0, foot);
      for (let i = LIQUID.fixed; i < used; i++) {
        banks[i] = whole || asked === 'near' ? bankPull(i) : Math.min(bankPull(i), heroPull(frame.camera, i));
      }
      const u = made.m.uniforms;
      const S0 = place0.size;
      const k = 0.7 * S0 + 0.8 * S0 * shape.bass;
      u.k.value = k;
      u.wobble.value = 0.04 + 0.05 * ((ctx.u.to?.blobs ?? ctx.u).high?.value ?? 0);
      u.time.value = time;
      u.finish.value = finish;
      u.glow.value = Math.min(1, shape.bass + squeeze.x * 0.6);
      const wide = ctx.city === true && ctx.cityGap ? pullIn(used, ctx.cityGap(foot.x, foot.z)) : 1;
      let live = fill(u, used, wide, k);
      if (live > 0 && shareOf(frame.camera, box) > HELD) {
        // the widest pull that holds the box, by halving: it follows the box's place without a step
        let lo = 0;
        let hi = wide;
        for (let i = 0; i < 9; i++) {
          const mid = (lo + hi) / 2;
          fill(u, used, mid, k);
          if (shareOf(frame.camera, box) > HELD) hi = mid;
          else lo = mid;
        }
        live = fill(u, used, lo, k);
      }
      state.count = live;
      if (live === 0 || box.max.y <= box.min.y || sink >= 1) {
        if (sink >= 1) {
          age = -1;
          state.age = age;
          // one that gave way is over: the next waits for its phrase
          if (under) {
            under = false;
            n++;
            rest = REST_S;
          }
        }
        off();
        return;
      }
      u.lo.value.copy(box.min);
      u.hi.value.copy(box.max);
      place(made.march, box.min, box.max);
      place(made.blit, box.min, box.max);
      made.sheet.position.set(foot.x, 0.06, foot.z);
      made.sheet.scale.set(44, 1, 44);
      made.sheet.updateMatrixWorld();
      const rise = riseOf(age);
      u.pool.value.set(foot.x, foot.z, S0 * 1.3, rise * (1 - sink));
      // nothing lies on the water where the fold hides the body
      probe.set(foot.x, S0 * 2.2 * place0.low, foot.z).project(frame.camera);
      u.strength.value = (kept(probe) ? 1 : 0) * (1 - sink);
      left[0] = spot0.x - foot.x;
      left[1] = spot0.z - foot.z;
      ripplesOf(sized, age, rings, left);
      for (let i = 0; i < 4; i++) u.rings.array[i].set(foot.x + rings[i * 4], foot.z + rings[i * 4 + 1], rings[i * 4 + 2], rings[i * 4 + 3]);
      made.on = true;
      state.built = true;
      draw();
    },
    hide() {
      off();
      state.shown = false;
      state.age = -1;
    },
    dispose() {
      drop();
    },
  };
};
