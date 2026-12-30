/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's air layer: depth haze and soft light shafts in every world (tsl/shafts.js has the shading). The haze is part of
// the post composite (tsl/post.js reads the scene through it, in linear before bloom and tone, with one depth tap), so this
// layer only writes its numbers each frame: a veil toward a colour of the palette's dark base, its density and cap per world
// kind (`KINDS`), thinner where a land world's own fog already veils. The shafts are a pass of their own, drawn by the post
// chain into a half-size target after the scene's depth exists and read by the composite with one tap; the pass is made
// only while shafts are shown (a seeded share of the visits, `SHAFT_SHARE`) and the budget's `wfx` sheds it, leaving the haze
// (a phone keeps the one depth tap). Covers, hits, the vignette, the folds, the edge pass, the grain and the dither all come
// after the air, because it is inside the picture they work on.
//
// The pick is pure: a seed and a world kind give the same air (the shafts' share, place, scale and reach, the drift, the
// haze's density and tint); live input never enters it. The light sits where the sun is on screen in the worlds that have a
// sky, at the far end in the tunnel, and over the top edge elsewhere; its place is written each frame and only moves with the
// camera. The shafts' drift follows the Motion level of the frame (Calm half, Still none); a still keeps
// the seeded phase.
//
// The shafts' pass is at most one: made at the first frame that can draw it (the scene's depth exists) and compiled in the
// background, kept from one visit to the next while it is wanted. The next visit's is made ahead when the world runtime asks
// for the next world (the layer wraps `ctx.atmo.prepare`, which worlds/index.js calls with the next kind and seed), so the take
// only swaps. A pass neither visit wants is let go, and the budget giving the shafts up lets it go. The strength rises over
// `IN_S` at each visit; a still is whole. A budget swap inside a visit never restarts the haze's rise.
//
// Colours (linear, written per frame): the haze is the palette's dark base (`u.colBase`, the 60 %) with `tint` of the lit pair
// pulled toward grey; the shafts are the lit pair (`u.colA`, `u.colB`) lifted toward white, the accent at most a touch.
//
//   IN_S                    the rise to full strength, seconds
//   KINDS                   per world kind: the haze's `density` (per unit of eye distance), `cap` (its share at most), `sky` (the
//                           share of the cap kept in the sky's horizon band), `band` (how fast that band thins, per screen
//                           height; `AIR.band` when absent, 0 flat: space, whose only surface is the nebula dome at the far
//                           plane), `fog` (a land world with a fog of its own: the haze leaves out what that fog gives),
//                           `tone` (the share of the haze's colour kept, 1 when absent: deep water veils toward a near-black, so
//                           what lies far down stays dark), `beam` (the share of the shafts' strength kept, 1 when absent) and
//                           where the shafts' light sits (`light`)
//   HAZE_VARY, TINT         the per-visit spread of the haze: the density factor's range and the lit share of its colour
//   ACCENT_TOUCH            how much of the accent the lit colour takes
//   SHAFT_SHARE             the share of visits that carry shafts
//   pickAir(seed, kind)     -> `{ shafts, x, count, decay, reach, beam, drift, haze, tint }`, pure
//   roleColours(u, pick, out)  writes the haze's and the shafts' linear colours from the palette's roles into `out`
//   shaftsLayer(ctx, { asked, hazeAsked })  the layer factory; `asked` the debug word (`shafts:on` / `shafts:off`), `hazeAsked`
//                           (`haze:off` keeps the haze away)
//
// The layer carries `state` (`{ built, shafts, k, shaftK, warmed, made, ahead, kind, lightX, lightY, haze, phase }`; `atSun` whether
// the light is the sun; `ahead` whether the visit made ahead wants the shafts: true, false, or null for none known).

import { ASKED } from '../debug.js';
import { hashStr, mulberry } from '../rng.js';
import { AIR, DRIFT, OPEN, RAY, createShaftsMaterial } from '../tsl/shafts.js';
import { frameLevel } from './marks.js';
import { clamp as clamp01, ease } from '../num.js';
import { luma } from '../palette.js';

export const IN_S = 1.4;
export const SHAFT_SHARE = 0.6;
/** The haze's per-visit density factor (a range) and the lit pair's share of its colour (a range). */
export const HAZE_VARY = Object.freeze([0.75, 1.3]);
export const TINT = Object.freeze([0.04, 0.09]);
export const ACCENT_TOUCH = 0.15;
const LIGHT_GREY = { haze: 0.45, shaft: 0.3 };
const SHAFT_WHITE = 0.3;

/** Per world kind: the haze (its density per unit, its cap, the share kept in the sky's band), whether the world's own fog is
 * left out of it (`fog`) and where the light sits. */
export const KINDS = Object.freeze({
  ground: { density: 0.0035, cap: 0.3, sky: 0, fog: true, light: 'sun' },
  sky: { density: 0.003, cap: 0.28, sky: 0.3, light: 'sun' },
  mirror: { density: 0.0035, cap: 0.3, sky: 0, fog: true, light: 'sun' },
  grid: { density: 0.008, cap: 0.38, sky: 0.06, light: 'top' },
  data: { density: 0.008, cap: 0.36, sky: 0.05, light: 'top' },
  space: { density: 0.005, cap: 0.3, sky: 0, band: 0, light: 'top' },
  underwater: { density: 0.010, cap: 0.34, sky: 0.08, tone: 0.05, beam: 0.5, light: 'top' },
  tunnel: { density: 0.012, cap: 0.4, sky: 0.04, light: 'far' },
});

/** The air of the world `kind` of `seed`: pure. */
export function pickAir(seed, kind) {
  const r = mulberry(hashStr(`air:${seed}\u0000${kind}`));
  const shafts = r() < SHAFT_SHARE;
  const out = {
    shafts,
    x: 0.22 + r() * 0.56,
    count: 3.5 + r() * 3.5,
    decay: 1.2 + r() * 0.9,
    reach: 60 + r() * 70,
    beam: 0.16 + r() * 0.1,
    drift: r() * 20,
  };
  out.haze = HAZE_VARY[0] + r() * (HAZE_VARY[1] - HAZE_VARY[0]);
  out.tint = TINT[0] + r() * (TINT[1] - TINT[0]);
  return out;
}

/** The palette's roles as linear colours: `out.haze` the dark base (`u.colBase`) with `tint` of the lit pair (grey 45 %, the
 * accent at most `ACCENT_TOUCH` of it), `out.shaft` the lit pair (the accent a touch, grey 30 %) lifted toward white, both at
 * the scene's `fade` (the composite adds them after the materials took it, so a scene at black has no air either). `out`
 * holds two `Color`s and a scratch one (`lit`); nothing is made. */
export function roleColours(u, pick, out) {
  const base = u.colBase?.value ?? u.colA.value;
  const accent = u.colAccent?.value ?? u.colA.value;
  const a = u.colA.value;
  const b = u.colB.value;
  // the haze's lit part: the pair at .4 toward B, the accent a touch, pulled toward its grey
  out.lit.copy(a).lerp(b, 0.4).lerp(accent, ACCENT_TOUCH);
  let l = luma(out.lit);
  out.lit.r += (l - out.lit.r) * LIGHT_GREY.haze;
  out.lit.g += (l - out.lit.g) * LIGHT_GREY.haze;
  out.lit.b += (l - out.lit.b) * LIGHT_GREY.haze;
  out.haze.copy(base).lerp(out.lit, pick.tint);
  // the shafts: the pair at .35 toward B, the accent a touch, a little grey, then toward white
  out.lit.copy(a).lerp(b, 0.35).lerp(accent, ACCENT_TOUCH * 0.8);
  l = luma(out.lit);
  out.lit.r += (l - out.lit.r) * LIGHT_GREY.shaft;
  out.lit.g += (l - out.lit.g) * LIGHT_GREY.shaft;
  out.lit.b += (l - out.lit.b) * LIGHT_GREY.shaft;
  out.shaft.copy(out.lit);
  out.shaft.r += (1 - out.shaft.r) * SHAFT_WHITE;
  out.shaft.g += (1 - out.shaft.g) * SHAFT_WHITE;
  out.shaft.b += (1 - out.shaft.b) * SHAFT_WHITE;
  const fade = u.fade?.value ?? 1;
  out.haze.multiplyScalar(fade);
  out.shaft.multiplyScalar(fade);
  return out;
}

export const shaftsLayer = (ctx, { asked: askedWord = ASKED?.shafts ?? null, hazeAsked = ASKED?.haze ?? null } = {}) => {
  const { T, S, gpu } = ctx;
  let asked = askedWord;
  let hazeWord = hazeAsked;
  const size = new T.Vector2();
  const spot = new T.Vector3();
  const fwd = new T.Vector3();
  const sun = new T.Vector3();
  const colours = { haze: new T.Color(), shaft: new T.Color(), lit: new T.Color() };
  // the shafts' pass: `{ pass, quad, scene, camera, warmed }` or null
  let made = null;
  let hidden = false;
  let still = false;
  let count = 0;
  let kind = 'ground';
  let pick = pickAir(0, 'ground');
  // the visit made ahead wants the shafts: true, false, or null for none known
  let aheadWants = null;
  let k = 0; // the haze's rise
  let shaftK = 0; // the shafts' rise
  let phase = 0;
  let wfx = true;
  let fresh = false; // the visit's numbers are not in the air yet
  const state = {
    built: false, shafts: false, k: 0, shaftK: 0, warmed: 0, made: 0, ahead: null, kind, lightX: 0.5, lightY: -0.1, atSun: false, haze: 0, phase: 0,
  };

  const air = () => ctx.air ?? null;
  const wantOf = (p) => (asked === 'on' ? true : asked === 'off' ? false : p.shafts) && wfx;

  /** Let the pass go: its material, and the target back to nothing. */
  function drop() {
    if (!made) return;
    made.pass.material.dispose();
    made = null;
    const a = air();
    if (a) {
      a.uniforms.shaftOn.value = 0;
      a.draw = null;
      a.size(1, 1);
    }
  }

  /** Compile the pass in the background as the pipeline its draw uses (the chain's compile line: its vertex program and its target's depth), small: no frame is drawn for it. */
  function compile(rec) {
    const a = air();
    const finish = () => {
      if (made === rec && !rec.warmed) {
        rec.warmed = true;
        state.warmed++;
      }
    };
    if (typeof a?.compile !== 'function') {
      finish();
      return;
    }
    Promise.resolve(a.compile(() => draw(rec), () => made === rec)).then(finish, finish);
  }

  function make(depth) {
    const pass = createShaftsMaterial({
      T, S, lib: ctx.lib, depth, near: ctx.camera.near, far: ctx.camera.far,
    });
    const quad = new T.QuadMesh(pass.material);
    made = {
      pass, quad, warmed: false,
    };
    count++;
    state.made = count;
    shaftK = still ? 1 : 0;
    air().draw = () => drawNow();
    compile(made);
  }

  /** The pass into the air's target (half the canvas): the draw, and what the compile runs. */
  function draw(rec) {
    const a = air();
    const renderer = gpu.renderer;
    renderer.getDrawingBufferSize(size);
    const w = Math.max(2, Math.ceil(size.x / 2));
    const h = Math.max(2, Math.ceil(size.y / 2));
    a.size(w, h);
    a.uniforms.shaftPx.value.set(1 / a.target.width, 1 / a.target.height);
    renderer.setRenderTarget(a.target);
    rec.quad.render(renderer);
  }

  /** Called by the post chain after the scene's pass, while the shafts are on show. */
  function drawNow() {
    const rec = made;
    if (!rec || !air() || hidden || air().uniforms.shaftOn.value === 0) return;
    draw(rec);
  }

  /** Write the visit's numbers into the air. */
  function apply() {
    const un = air().uniforms;
    const spec = KINDS[kind] ?? KINDS.ground;
    un.density.value = spec.density * pick.haze;
    un.cap.value = spec.cap;
    un.sky.value = spec.sky;
    un.band.value = spec.band ?? AIR.band;
    k = still ? 1 : 0;
    shaftK = still ? 1 : shaftK;
    fresh = false;
  }

  /** Where the light is on the screen (uv, y down) for this frame's camera, written into `un.light`; the horizon into the haze's. */
  function aim(un, hazeU, camera, spec) {
    let lx = pick.x;
    let ly = -0.14;
    let atSun = false;
    const p = camera.position;
    // (places in the level picture, y down: turned as the camera is at the end)
    const turned = ctx.u?.turned?.value ?? null;
    const c = turned === null ? 1 : turned.x;
    const s = turned === null ? 0 : turned.y;
    const a = camera.aspect;
    if (spec.light === 'sun' && ctx.env?.sunDir && (ctx.env.sunI?.value ?? 1) > 0.05) {
      sun.copy(ctx.env.sunDir.value).multiplyScalar(200).add(p);
      spot.copy(sun).project(camera);
      const px = spot.x * a;
      const sx = (px * c - spot.y * s) / a;
      const sy = spot.y * c + px * s;
      if (spot.z < 1 && Math.abs(sx) < 1.6 && sy > -1.2) {
        lx = sx * 0.5 + 0.5;
        ly = 0.5 - sy * 0.5;
        atSun = true;
      }
    } else if (spec.light === 'far') {
      camera.getWorldDirection(fwd);
      spot.copy(fwd).multiplyScalar(300).add(p).project(camera);
      lx = spot.x * 0.5 + 0.5;
      ly = 0.5 - spot.y * 0.5;
    }
    if (s !== 0 || c !== 1) {
      const px = (lx - 0.5) * a;
      const py = ly - 0.5;
      lx = (px * c - py * s) / a + 0.5;
      ly = px * s + py * c + 0.5;
    }
    if (turned !== null) {
      hazeU.turned.value.copy(turned);
      if (un) un.turned.value.copy(turned);
    }
    if (un) {
      un.light.value.set(lx, ly);
      // only the sky lies behind the sun; the other lights stand in the world, and what is past the shafts' own near range covers none of them
      if (atSun) un.clear.value.set(camera.far * RAY.sky[0], camera.far * RAY.sky[1], 1);
      else un.clear.value.set(pick.reach * OPEN.from, pick.reach * OPEN.to, spec.light === 'far' ? 1 : 0);
    }
    state.atSun = atSun;
    state.lightX = lx;
    state.lightY = ly;
    // the horizon: where the camera's level line crosses the level picture
    camera.getWorldDirection(fwd);
    const flat = Math.sqrt(fwd.x * fwd.x + fwd.z * fwd.z);
    hazeU.horizon.value = flat > 1e-2 ? 0.5 + (0.5 * camera.projectionMatrix.elements[5] * fwd.y) / flat : fwd.y > 0 ? 1.5 : -0.5;
  }

  /** The air off: the haze at nothing, the shafts' target not read. */
  function off() {
    const a = air();
    if (!a) return;
    a.uniforms.level.value = 0;
    a.uniforms.shaftOn.value = 0;
  }

  const layer = {
    name: 'shafts',
    group: 'post',
    object: null,
    state,
    get built() { return made !== null; },
    hide() {
      hidden = true;
      off();
    },
    /** Keep the shafts on or off (`on`, `off`) or let the seed pick (`null`), for the checks. */
    force(word) {
      asked = word;
    },
    /** Keep the haze away (`off`) or in (`null`), for the checks. */
    forceHaze(word) {
      hazeWord = word;
    },
    /** The next visit (`kind`, `seed`) is being made ahead: its pass is made too, and compiled in the background. */
    prepare(nextKind, nextSeed) {
      aheadWants = nextKind == null ? null : wantOf(pickAir(nextSeed, nextKind));
      state.ahead = aheadWants;
    },
    build(seed, isStill = false) {
      still = isStill;
      kind = ctx.world?.kind ?? 'ground';
      pick = pickAir(seed, kind);
      wfx = ctx.atmo?.wfx !== false;
      aheadWants = null;
      state.ahead = null;
      fresh = true;
      phase = 0;
      shaftK = still ? 1 : 0;
      state.kind = kind;
    },
    update(frame) {
      hidden = false;
      const a = air();
      if (!a) return;
      const depth = ctx.chainTextures?.depth ?? null;
      if (frame.budget) wfx = frame.budget.wfx !== false;
      if (aheadWants === true && !wfx) aheadWants = false;
      const wantNow = wantOf(pick);
      // the pass neither this visit nor the one made ahead wants goes
      if (!wantNow && aheadWants !== true) drop();
      if (depth && !made && (wantNow || aheadWants === true)) make(depth);
      state.built = made !== null;
      if (fresh) apply();
      const un = a.uniforms;
      const spec = KINDS[kind] ?? KINDS.ground;
      const camera = frame.camera;
      if (camera) aim(made?.pass.uniforms, un, camera, spec);
      // the haze: its rise (kept across a budget swap), its colour (per frame, from the palette's roles) and a land world's own fog
      if (k < 1) k = Math.min(1, k + (frame.dt ?? 0) / IN_S);
      const face = ease(k);
      un.level.value = hazeWord === 'off' ? 0 : clamp01(face);
      un.ownFog.value = spec.fog ? (ctx.env?.fogD?.value ?? 0) : 0;
      roleColours(ctx.u, pick, colours);
      un.colour.value.copy(colours.haze).multiplyScalar(spec.tone ?? 1);
      state.haze = un.level.value;
      state.k = k;
      // the shafts: current while this visit wants them and the pass is made
      const showing = made !== null && wantNow;
      state.shafts = showing;
      if (!made) {
        un.shaftOn.value = 0;
        state.shaftK = shaftK;
        return;
      }
      const sp = made.pass.uniforms;
      sp.colour.value.copy(colours.shaft);
      sp.beam.value = pick.beam * (spec.beam ?? 1);
      sp.count.value = pick.count;
      sp.decay.value = pick.decay;
      sp.reach.value = pick.reach;
      if (camera) sp.aspect.value = camera.aspect;
      // the drift follows the frame's Motion level (Calm half, Still none); a still keeps the seeded phase
      if (!still) phase += (frame.dt ?? 0) * frameLevel(frame) * DRIFT.rate;
      sp.phase.value = phase + pick.drift;
      state.phase = phase;
      const shown = showing && (made.warmed || still);
      if (shown && shaftK < 1) shaftK = Math.min(1, shaftK + (frame.dt ?? 0) / IN_S);
      const sface = ease(shaftK);
      sp.level.value = shown ? clamp01(sface) * (1 - (ctx.fold?.shade ?? 0)) : 0; // the land stands before the sun
      // the target is read only while the pass is on show; a pass made ahead is drawn at no strength only when it is
      un.shaftOn.value = shown ? 1 : 0;
      state.shaftK = shaftK;
    },
    dispose() {
      drop();
      off();
    },
  };

  // the world runtime asks the atmosphere's record for the next visit (worlds/index.js `prepare`): the air's pass for it
  // is made ahead on the same call
  const atmo = ctx.atmo;
  const prepareAtmo = atmo?.prepare;
  if (atmo && prepareAtmo) {
    atmo.prepare = (nextKind, nextSeed, ...rest) => {
      layer.prepare(nextKind, nextSeed);
      return prepareAtmo(nextKind, nextSeed, ...rest);
    };
  }
  return layer;
};
