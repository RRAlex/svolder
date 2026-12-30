/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The grid world: the land as a wireframe over low rolling ground, no plants, reached as the world dissolves into
// lines (the `dissolve` journey), shown alone with `?vg-debug=world:grid`. The module is the contract of
// worlds/index.js (`{ name, off, flight, build, update, journey, dispose }`, one made for each mount).
//
//   the ground     the land's height is squashed to a fraction (`relief`, 0.08 to 0.22 by seed) so the hills
//                  become a soft roll; the squash is one function (`gridHeight`) in the land's vertex hook (the
//                  GPU) and on the terrain's `height` (the camera, the beacons, the hero and the plan layers read
//                  it), so the flight stays above the ground it sees; the dissolve's live mix eases both the same
//                  way (1 at build, so a still shows the finished grid)
//   the lines      the land's colour hook draws a lattice over the dark lit ground, every `major` cells a brighter line, the
//                  colours of the visit's scheme by distance, from the camera to the horizon; the lattice is the
//                  fill's surface on show (worlds/fill/grid.js: square, diamond, triangle, nodes, hex, polar, scanline, a run
//                  of a few bars each with a blend, tsl/grid.js); the ground fades to the land's own fog colour toward
//                  the horizon, so no band shows there; the lattice lies in drifting patches of a slow noise mask (`mix` of
//                  `gridOf`, layers/ground-mix.js) over the land's own surface, mostly lattice or mostly ground by visit
//   the morph      each kick (a beat event of the director) sends a ring out from the camera along the ground: the
//                  lines brighten in it and the ground swells, the downbeat the more; a slow swell of the bass
//                  rolls under the flight. Calm halves it, Still stops it
//   the dissolve   `dissolveMix(J)` eases the look in over the journey's second half (the land loses its own
//                  colour and relief as the lines come); a still or a warp shows the finished grid
//   the flight     a long gentle S over the flat ground (`gridLine`), at its usual height
//   the look       a scheme of the visit (`GRID_SCHEMES`, worlds/looks.js): a way to share out colours, not a hue: two colours near
//                  and far with a third in the bright lines, a run of three, blocks of cells each its own, dark lines on a
//                  ground that glows, almost white with one strong colour, one colour under a sun of another, or the pink and
//                  cyan everyone knows. Its hues are roles of the scene's set (`lib.tones`), and a horizon (`GRID_HORIZONS`: a setting
//                  sun, a ringed planet, a mountain wireframe, none) stands in them, one backdrop quad of its own
//                  (tsl/horizon.js) that exists only while the world shows. The visit takes the scheme and the horizon the
//                  page showed longest ago (`visitPick`). `grid:<scheme>` and `horizon:<name>` force them
// Pure parts (`gridOf`, `gridHeight`, `gridLine`, `dissolveMix`, `pulseOf`, `moveDissolve`) and the words
// (`grid:<style>`, `askedGrid`: the four styles of the world with no fill) have no GPU. y convention: the hooks work in world
// space (y up, the camera looks toward -z); nothing here reads `screenUV`. Nothing a frame allocates: the uniforms are written in place.

import { hashStr, mulberry } from '../rng.js';
import { frameLevel } from '../layers/marks.js';
import { HORIZON, horizonMaterial } from '../tsl/horizon.js';
import { GRID_SURFACES } from '../tsl/grid.js';
import { drawMix, maskNode } from '../layers/ground-mix.js';
import fill, { gridInk } from './fill/grid.js';
import { blendSurfaces } from './fill-kit.js';
import { surfaceNames } from './fill.js';
import {
  GRID_HORIZONS, GRID_BY_DRUMS, GRID_SCHEMES, askedWord, gridLook, isWord, visitPick,
} from './looks.js';
import { clamp, near as nearTo, sst } from '../num.js';
import { BACK_LAYER } from '../backdrop.js';
import { fillOff } from '../address.js';
import { createStance } from './stance.js';

const SCHEME_NAMES = GRID_SCHEMES.map((x) => x.name);

export const GRID_STYLES = Object.freeze(['square', 'diamond', 'triangle', 'nodes']);

/** The numbers of the world. `pulseSpeed` units a second a ring travels, `pulseLife` seconds a ring lives. */
export const GRID = Object.freeze({
  relief: Object.freeze([0.08, 0.22]),
  cell: Object.freeze([2.4, 4.6]),
  major: Object.freeze([4, 7]),
  pulseSpeed: 64,
  pulseLife: 2.6,
  pulseWidth: 4.5,
  swell: 0.34,
});

const TAU = Math.PI * 2;

/** The grid of `seed`: `{ style, relief, cell, major, phase, amp, mix }` (the squash of the land's height, the cell's
 * edge in units, the cells to a bright line, the flight's phase, the sway's reach and the ground mix `[scale, thr, vx, vz]` of layers/ground-mix.js). Pure. */
export function gridOf(seed) {
  const r = mulberry(hashStr(`grid${seed}`));
  const [r0, r1] = GRID.relief;
  const [c0, c1] = GRID.cell;
  const [m0, m1] = GRID.major;
  return {
    style: GRID_STYLES[Math.min(GRID_STYLES.length - 1, Math.floor(r() * GRID_STYLES.length))],
    relief: r0 + r() * (r1 - r0),
    cell: c0 + r() * (c1 - c0),
    major: m0 + Math.floor(r() * (m1 - m0 + 1)),
    phase: r() * TAU,
    amp: 5 + r() * 9,
    mix: drawMix(r, 'grid'),
  };
}

/** The ground's height in the grid world from the land's own `h`: the land's height eased by `mix` (1 the squashed
 * ground, 0 the land whole, the dissolve's live value) above the water, the bed as it was. */
export const gridHeight = (h, relief, mix = 1) => (h > 0 ? h * (1 + (relief - 1) * mix) : h);

/** The flight line of a grid `{ phase, amp }`: `{ flightX(z), flightY(z) }`, a slow S at the ground's own height. */
export function gridLine({ phase, amp }) {
  return {
    flightX: (z) => amp * (Math.sin(z * 0.011 + phase) + 0.4 * Math.sin(z * 0.027 + phase * 2)),
    flightY: () => 0,
  };
}

/** How far the grid look is in (0 to 1) for the journey state `J` (vj/state.js `V.journey`): 1 with no dissolve
 * (a still, a warp, the world shown alone); the dissolve in comes over its second half, the way out over its first. */
export function dissolveMix(J) {
  if (!J || J.kind !== 'dissolve') return 1;
  return J.reverse ? 1 - sst(0.08, 0.5, J.k) : sst(0.5, 0.88, J.k);
}

/** The strength of the ring a beat sends (0 to 1) at the motion level `level`: the downbeat full, the others
 * less; none at Still. */
export const pulseOf = (beat, level) => (level > 0 ? level * (((beat | 0) % 4 === 0) ? 1 : 0.45) : 0);

/** The camera's move in the dissolve (`MOVES.dissolve` of vj/journey.js): it lifts and looks down at the ground
 * as it goes to lines; one smooth bump from nothing to nothing, so the camera is continuous at both ends. The way
 * back is the same bump (a bump run in reverse is itself). */
export function moveDissolve(pose, k) {
  const b = Math.sin(Math.PI * clamp(k)) ** 2;
  pose.y += 3.2 * b;
  pose.lookY -= 2.6 * b;
}

/** The grid words: `grid:<name>` shows one lattice (the fill's surface word, `surfaceNames('grid')`; under `fill:off` only a name of
 * `GRID_STYLES` keeps one style), `grid:<scheme>` a colour scheme, `horizon:<name>` a horizon. */
export const isGridWord = (w) => (w.startsWith('grid:') && (GRID_STYLES.includes(w.slice(5)) || SCHEME_NAMES.includes(w.slice(5))))
  || isWord(w, 'horizon:', GRID_HORIZONS);

/** The style the address asks for (the `vg-debug` words of `search`), or null (it is read when the fill is off). */
export const askedGrid = (search) => askedWord(search, 'grid:', GRID_STYLES);

export const createGrid = () => {
  // what a mount keeps: the context built with, the seed's grid, the uniforms (made once, the hooks read them),
  // the varying the land's vertex stage hands the colour, the squash put on the terrain
  const stance = createStance(gridHeight);
  const st = {
    ctx: null, seed: 0, look: gridOf(0), U: null, stash: null, mix: 1,
  };
  // the visit's scheme and horizon (picked at its build), its colours of the scene's set, the scheme's mix of them, the horizon quad
  const visit = {
    scheme: null, horizon: null, tones: null, look: {}, mesh: null, geometry: null,
  };
  const pulse = {
    x: 0, z: 0, r: 0, s: 0, age: 9,
  };
  // whether the fill's pairs colour the ground (else the seed's one style does), and the hook of each style (made once)
  const shown = { fill: false };
  const plains = {};
  let flow = 0;
  let fx = null;
  // the horizon's quad of the twin made ahead, for the build that follows
  let kept = null;
  let lastTime = null;

  /** The uniforms, made on the first build of the mount. */
  const uniforms = (ctx) => {
    if (st.U) return st.U;
    const { T, S } = ctx;
    st.U = {
      relief: S.uniform(0.15),
      cell: S.uniform(3),
      major: S.uniform(5),
      mix: S.uniform(1),
      flow: S.uniform(0),
      amp: S.uniform(0),
      mix4: S.uniform(new T.Vector4(0.015, 0.5, 1, 0)),
      pulse: S.uniform(new T.Vector4(0, 0, 0, 0)),
      centre: S.uniform(new T.Vector2(0, 0)),
      ...gridInk(ctx),
    };
    return st.U;
  };

  // the land ring's vertex position, squashed, with the swell and the beat's ring
  const vertex = (node) => {
    const { S } = st.ctx;
    const u = st.ctx.u.to?.world ?? st.ctx.u; // its cable's levels (layers.js)
    const U = st.U;
    const {
      float, vec3, sin, exp, length, mix, smoothstep, select, varying,
    } = S;
    const relief = mix(float(1), U.relief, U.mix);
    const ring = exp(length(node.xz.sub(U.pulse.xy)).sub(U.pulse.z).div(GRID.pulseWidth).pow2().negate())
      .mul(U.pulse.w);
    const roll = sin(node.z.mul(0.07).add(U.flow.mul(1.3))).mul(0.6)
      .add(sin(node.x.mul(0.11).sub(U.flow)).mul(0.4)).mul(u.bass.mul(0.6).add(0.4));
    const lift = roll.mul(GRID.swell).mul(U.amp).add(ring.mul(0.9))
      .mul(smoothstep(0.2, 1.2, node.y)).mul(U.mix);
    const above = node.y.greaterThan(0);
    const placed = vec3(node.x, select(above, node.y.mul(relief), node.y).add(lift), node.z);
    st.stash = varying(placed, 'gdW');
    return placed;
  };

  // the land's colour with a lattice drawn over it: `surface(ctx, uvw)` is the ink of the lines of one pixel (tsl/grid.js)
  const colourOf = (surface) => (col) => {
    if (!st.stash) return col;
    const { S, lib } = st.ctx;
    const u = st.ctx.u.to?.world ?? st.ctx.u; // its cable's levels (layers.js)
    const U = st.U;
    const {
      float, vec3, mix, length, smoothstep, exp, cameraPosition, floor, fract, sin, dot, clamp: hold,
    } = S;
    const p = st.stash.xz;
    const dist = length(st.stash.sub(cameraPosition));
    // a line's width in cells: about a pixel at any distance
    const w = dist.mul(0.0011).add(0.012).div(U.cell);
    const hit = exp(length(p.sub(U.pulse.xy)).sub(U.pulse.z).div(GRID.pulseWidth).pow2().negate())
      .mul(U.pulse.w);
    const q = p.div(U.cell).toVar();
    // by distance, or (`block`) each block of cells one of the three colours, more alike the farther
    const cellOf = (at) => fract(sin(floor(at.x).mul(127.1).add(floor(at.y).mul(311.7))).mul(43758.5453));
    const lot = cellOf(q.div(U.major)).toVar();
    const depth = mix(mix(U.near.node, U.mid.node, smoothstep(6, 60, dist)), U.far.node, smoothstep(45, 170, dist));
    const blocks = mix(mix(U.near.node, U.far.node, smoothstep(0.4, 0.42, lot)), U.bold.node, smoothstep(0.76, 0.78, lot));
    const tone = mix(depth, blocks, U.block.mul(float(1).sub(smoothstep(90, 220, dist))))
      .mul(u.high.mul(0.7).add(u.bass.mul(0.3)).add(0.9)).toVar();
    // the shared nodes are made once, before the blend's branches use them
    const lines = surface(st.ctx, {
      zc: p.y, p, q, w: w.toVar(), dist, tone, bold: U.bold.node, centre: U.centre, cell: U.cell, major: U.major, hit: hit.toVar(),
    });
    // a ground that glows (`fill`): tiles of light, each its own brightness, and the lines cut dark into it
    const cut = hold(dot(lines, vec3(1)).div(dot(tone, vec3(0.62)).max(0.02)), 0, 1);
    const tile = cellOf(q).mul(0.75).add(0.12).mul(u.bass.mul(0.6).add(0.55)).add(hit.mul(0.5));
    const floorLit = mix(tone, U.bold.node, smoothstep(0.72, 0.95, lot)).mul(tile).mul(float(1).sub(cut)).mul(0.62);
    const lit = mix(lines, floorLit, U.fill);
    const far = float(1).sub(smoothstep(60, 300, dist));
    const ink = lib ? lib.frost(lit.mul(far), u.frost).mul(u.fade) : lit.mul(far);
    const ground = col.rgb.mul(mix(float(0.16), float(1), smoothstep(120, 320, dist)));
    // the lattice lies in drifting patches over the land's own surface (layers/ground-mix.js)
    const patch = maskNode(S, st.ctx.shading.nd2, p, u.time, U.mix4, u.bass);
    return S.vec4(mix(col.rgb, ground.add(ink), U.mix.mul(patch)), col.a);
  };
  // the hooks: one per style for a world with no fill (the land takes a hook by identity), and one per fill pair
  const plainFor = (style) => (plains[style] ??= colourOf(GRID_SURFACES[style]));
  const pairColour = (ctx, a, b) => ctx.fill.hookFor(`grid:${a}:${b}`,
    () => colourOf((cc, uvw) => blendSurfaces(cc, fill, { a, b }, uvw)));

  /** The scheme and horizon of a new visit and its colours, made at the build so the horizon's quad exists with the world. A
   * build on a stage and the live one that follows ask for the same seed, so they get the same names. */
  const choose = (ctx) => {
    visit.scheme = visitPick(ctx, 'look:grid', SCHEME_NAMES, st.seed, 'grid:', GRID_BY_DRUMS);
    visit.horizon = visitPick(ctx, 'look:horizon', GRID_HORIZONS, st.seed, 'horizon:');
    visit.tones?.drop();
    visit.tones = ctx.lib.tones(`grid:${st.seed}`, GRID_SCHEMES[SCHEME_NAMES.indexOf(visit.scheme)].spec);
  };
  /** The scheme's colours as they are this frame, into the lines' uniforms. */
  const paint = () => {
    const U = st.U;
    const look = gridLook(visit.scheme, visit.tones, visit.look);
    U.near.set(look.near);
    U.mid.set(look.mid);
    U.far.set(look.far);
    U.bold.set(look.bold);
    U.sun.set(look.sun);
    U.fill.value = look.fill;
    U.block.value = look.block;
  };
  /** The horizon's quad (once a visit, at the build, for a horizon that has a look): the material is the horizon's own. */
  const makeHorizon = (ctx, kind) => {
    const { T, S } = ctx;
    const U = st.U;
    visit.geometry = new T.PlaneGeometry(HORIZON.width, HORIZON.height);
    visit.mesh = new T.Mesh(visit.geometry, horizonMaterial(T, S, kind, { near: U.near.node, far: U.far.node, sun: U.sun.node }, U.mix));
    visit.mesh.frustumCulled = false;
    visit.mesh.layers.set(BACK_LAYER);
    visit.mesh.renderOrder = -1;
    ctx.scene.add(visit.mesh);
  };
  /** The lines' colours now, the horizon quad placed ahead of the camera each frame (nothing allocated). */
  const dress = (frame) => {
    if (visit.tones) paint();
    if (visit.mesh) {
      const kind = visit.horizon;
      // an extra of the world: with the budget's `wfx` given up it stays out of the draw (never compiled), like the data columns
      visit.mesh.visible = fx !== false;
      const c = frame.cam;
      visit.mesh.position.set(c?.x ?? 0, (c?.y ?? 0) + HORIZON.lift[kind], (c?.z ?? 0) - HORIZON.distance);
    }
  };

  return Object.freeze({
    name: 'grid',
    off: Object.freeze(['flora']),
    journey: Object.freeze({ from: 'ground', kind: 'dissolve' }),
    fill,
    flight: () => gridLine(st.look),
    /** For the checks: the uniforms' values and the ring in hand. */
    probe: () => ({
      flow,
      amp: st.U.amp.value,
      mix: st.U.mix.value,
      pulse: st.U.pulse.value,
      surface: shown.fill ? (surfaceNames('grid')[st.ctx.fill.surface.a] ?? null) : st.look.style,
      scheme: visit.scheme,
      horizon: visit.horizon,
      quad: Boolean(visit.mesh),
    }),

    build(ctx, seed) {
      st.ctx = ctx;
      st.seed = seed;
      const look = gridOf(seed);
      const asked = askedGrid(globalThis.location?.search);
      st.look = asked ? { ...look, style: asked } : look;
      const U = uniforms(ctx);
      U.relief.value = st.look.relief;
      U.cell.value = st.look.cell;
      U.major.value = st.look.major;
      U.mix4.value.set(...st.look.mix);
      U.mix.value = 1;
      U.amp.value = 0;
      U.pulse.value.set(0, 0, 0, 0);
      flow = 0;
      lastTime = null;
      st.mix = 1;
      pulse.s = 0;
      pulse.age = 9;
      fx = null;
      choose(ctx);
      paint();
      if (kept) {
        Object.assign(visit, kept);
        kept = null;
        ctx.scene.add(visit.mesh);
      } else if (visit.horizon !== 'none') makeHorizon(ctx, visit.horizon);
      // the camera, the beacons and the hero stand on the ground the land shows, at the dissolve's live mix
      stance.take(ctx.land?.mirror ?? null, st.look.relief);
      ctx.world.vertex = vertex;
      shown.fill = Boolean(ctx.fill?.uniforms && fill) && !fillOff(); // the fill's schedule picks the lattices along the flight
      if (shown.fill) {
        const first = ctx.fill.initialPair('grid', seed);
        ctx.world.colour = pairColour(ctx, first.a, first.b);
        ctx.world.fillWire = { colour: (a, b) => pairColour(ctx, a, b) };
      } else {
        ctx.world.colour = plainFor(st.look.style);
      }
    },

    update(ctx, frame) {
      const U = st.U;
      if (!U) return;
      fx ??= frame.wfx !== false;
      const level = frameLevel(frame);
      // the scene's seconds (the rig's time: mute stops it, pause slows it); Still stops here
      const now = frame.u?.time ?? 0;
      const dt = level > 0 && lastTime !== null ? clamp(now - lastTime, 0, 0.25) : 0;
      lastTime = now;
      dress(frame);
      const stilled = Boolean(frame.cues?.mute) || Boolean(frame.cues?.pause);
      flow += dt;
      U.flow.value = flow;
      st.mix = dissolveMix(frame.vj?.journey);
      U.mix.value = st.mix;
      stance.ease(st.mix); // the beacons stand on the ground as it eases
      U.amp.value = fx ? level : 0;
      // the polar rings circle the centre piece (the camera's way ahead while none shows)
      const hero = ctx.hero;
      // the switch between the two eases (a slab enters and leaves), so the rings never snap across the field
      const goalW = hero && hero.hs > 0 ? 1 : 0;
      st.centreW = st.centreW === undefined ? goalW : st.centreW + (goalW - st.centreW) * nearTo(dt, 1.5);
      const wayX = frame.cam?.x ?? 0;
      const wayZ = (frame.cam?.z ?? 0) - 40;
      U.centre.value.set(wayX + ((hero?.pos?.[0] ?? wayX) - wayX) * st.centreW, wayZ + ((hero?.pos?.[2] ?? wayZ) - wayZ) * st.centreW);
      if (fx && level > 0 && !stilled && frame.events) {
        for (let i = 0; i < frame.events.length; i++) {
          const e = frame.events[i];
          if (e.type !== 'beat') continue;
          pulse.x = frame.cam?.x ?? 0;
          pulse.z = frame.cam?.z ?? 0;
          pulse.r = 0;
          pulse.s = pulseOf(e.beat, level);
          pulse.age = 0;
        }
      }
      pulse.age += dt;
      pulse.r += dt * GRID.pulseSpeed;
      if (pulse.age > GRID.pulseLife || level === 0 || !fx) pulse.s = 0;
      U.pulse.value.set(pulse.x, pulse.z, pulse.r, pulse.s * (1 - sst(0, GRID.pulseLife, pulse.age)));
    },

    /** The world made ahead on `stage` is about to be built for real: what it compiled leaves the stage for that build. */
    handOver(stage) {
      if (!visit.mesh) return;
      kept = { mesh: visit.mesh, geometry: visit.geometry };
      stage.scene.remove(visit.mesh);
      visit.mesh = null;
      visit.geometry = null;
    },

    dispose(ctx) {
      stance.drop();
      st.stash = null;
      visit.tones?.drop();
      visit.tones = null;
      if (visit.mesh) {
        (ctx ?? st.ctx).scene.remove(visit.mesh);
        visit.geometry.dispose();
        visit.mesh.material.dispose();
        visit.mesh = null;
        visit.geometry = null;
      }
    },
  });
};
