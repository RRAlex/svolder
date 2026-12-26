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
//                  colour the palette's two, the near one at the camera and the far one at the horizon; the lattice is the
//                  fill's surface on show (worlds/fill/grid.js: square, diamond, triangle, nodes, hex, polar, scanline, a run
//                  of a few bars each with a blend, tsl/grid.js); the ground fades to the land's own fog colour toward
//                  the horizon, so no band shows there; the lattice lies in drifting patches of a slow noise mask (`mix` of
//                  `gridOf`, layers/ground-mix.js) over the land's own surface, mostly lattice or mostly ground by visit
//   the morph      each kick (a beat event of the director) sends a ring out from the camera along the ground: the
//                  lines brighten in it and the ground swells, the downbeat the more; a slow swell of the bass
//                  rolls under the flight. Calm halves it, Still and prefers-reduced-motion stop it
//   the dissolve   `dissolveMix(J)` eases the look in over the journey's second half (the land loses its own
//                  colour and relief as the lines come); a still or a warp shows the finished grid
//   the flight     a long gentle S over the flat ground (`gridLine`), at its usual height
//   the look       a colour scheme of the visit (`GRID_SCHEMES`: synthwave pink and cyan, mono green, amber, ice white, ultraviolet,
//                  the track's own palette; worlds/looks.js) picked from the seed and the track's palette at the visit's build,
//                  and a horizon (`GRID_HORIZONS`: a setting sun, a ringed planet, a mountain wireframe, none): the lines'
//                  near and far colours are the scheme's turned toward the palette, the horizon one backdrop quad of its own
//                  (tsl/horizon.js) that exists only while the world shows. `grid:<scheme>` and `horizon:<name>` force them
// Pure parts (`gridOf`, `gridHeight`, `gridLine`, `dissolveMix`, `pulseOf`, `moveDissolve`) and the words
// (`grid:<style>`, `askedGrid`: the four styles of the world with no fill) have no GPU. y convention: the hooks work in world
// space (y up, the camera looks toward -z); nothing here reads `screenUV`. Nothing a frame allocates: the uniforms are written in place.

import { hashStr, mulberry } from '../rng.js';
import { frameLevel } from '../layers/marks.js';
import { HORIZON, horizonMaterial } from '../tsl/horizon.js';
import { GRID_SURFACES } from '../tsl/grid.js';
import { drawMix, maskNode } from '../layers/ground-mix.js';
import fill, { gridInk } from './fill/grid.js'; // 0.44.0 4.4 hook
import { blendSurfaces } from './fill-kit.js'; // 0.44.0 4.4 hook
import { surfaceNames } from './fill.js'; // 0.44.0 4.4 hook
import {
  GRID_HORIZONS, GRID_SCHEMES, askedWord, gridLook, isWord, linearOf, palOf, pickOf,
} from './looks.js';

/** The backdrop's camera layer (tsl/post.js `BACK_LAYER`, which this module cannot import: that module imports the worlds). */
const BACK_LAYER = 1;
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
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const sst = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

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

/** Whether the address switches the fill off (`fill:off`: the world shows the seed's one style). */
const fillOff = () => /(^|[,=])fill:off(,|&|$)/.test(new URLSearchParams(globalThis.location?.search ?? '').get('vg-debug') ?? ''); // 0.44.0 4.4 hook

export const createGrid = () => {
  // what a mount keeps: the context built with, the seed's grid, the uniforms (made once, the hooks read them),
  // the varying the land's vertex stage hands the colour, the squash put on the terrain
  const st = {
    ctx: null, seed: 0, look: gridOf(0), U: null, stash: null, mirror: null, height: null, squashed: null, mix: 1,
  };
  // the visit's colour scheme and horizon (picked at its build), the palette's key, the horizon quad
  const visit = {
    scheme: -1, horizon: -1, key0: '', key1: '', look: {}, rgb: [0, 0, 0], mesh: null, geometry: null,
  };
  const pulse = {
    x: 0, z: 0, r: 0, s: 0, age: 9,
  };
  // whether the fill's pairs colour the ground (else the seed's one style does), and the hook of each style (made once)
  const shown = { fill: false };
  const plains = {};
  let flow = 0;
  let fx = null;
  // the horizon of the last build made on a stage: `{ seed, horizon }`
  let staged = null;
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
    const { S, u } = st.ctx;
    const U = st.U;
    const {
      float, vec3, sin, exp, length, mix, smoothstep, select, varying,
    } = S;
    const relief = mix(float(1), U.relief, U.mix);
    const ring = exp(length(node.xz.sub(U.pulse.xy)).sub(U.pulse.z).div(GRID.pulseWidth).pow(2).negate())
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
    const { S, u, lib } = st.ctx;
    const U = st.U;
    const {
      float, mix, length, smoothstep, exp, cameraPosition,
    } = S;
    const p = st.stash.xz;
    const dist = length(st.stash.sub(cameraPosition));
    // a line's width in cells: about a pixel at any distance
    const w = dist.mul(0.0011).add(0.012).div(U.cell); // 0.46.0 2.4 hook
    const hit = exp(length(p.sub(U.pulse.xy)).sub(U.pulse.z).div(GRID.pulseWidth).pow(2).negate())
      .mul(U.pulse.w);
    const tone = mix(U.near.node, U.far.node, smoothstep(10, 160, dist)).mul(u.high.mul(0.7).add(u.bass.mul(0.3)).add(0.9));
    // the shared nodes are made once, before the blend's branches use them
    const lit = surface(st.ctx, {
      zc: p.y, p, q: p.div(U.cell).toVar(), w: w.toVar(), dist, tone: tone.toVar(), centre: U.centre, cell: U.cell, major: U.major, hit: hit.toVar(),
    });
    const far = float(1).sub(smoothstep(60, 300, dist));
    const ink = lib ? lib.frost(lit.mul(far), u.frost).mul(u.fade) : lit.mul(far);
    const ground = col.rgb.mul(mix(float(0.16), float(1), smoothstep(120, 320, dist)));
    // the lattice lies in drifting patches over the land's own surface (layers/ground-mix.js)
    const patch = maskNode(S, st.ctx.shading.nd2, p, u.time, U.mix4, u.bass);
    return S.vec4(mix(col.rgb, ground.add(ink), U.mix.mul(patch)), col.a);
  };
  // the hooks: one per style for a world with no fill (the land takes a hook by identity), and one per fill pair
  const plainFor = (style) => (plains[style] ??= colourOf(GRID_SURFACES[style]));
  const pairColour = (ctx, a, b) => ctx.fill.hookFor(`grid:${a}:${b}`, // 0.44.0 4.4 hook
    () => colourOf((cc, uvw) => blendSurfaces(cc, fill, { a, b }, uvw)));

  /** The scheme and horizon of a new visit: the address's words, else the picks from the seed and the track's palette now (the uniform
   * block's eased pair), made at the build so the horizon's quad exists with the world. */
  const choose = (pal) => {
    const askedScheme = askedWord(globalThis.location?.search, 'grid:', SCHEME_NAMES);
    const askedHorizon = askedWord(globalThis.location?.search, 'horizon:', GRID_HORIZONS);
    visit.scheme = askedScheme ? SCHEME_NAMES.indexOf(askedScheme) : pickOf(st.seed, pal, 'grid', GRID_SCHEMES.length);
    visit.horizon = askedHorizon ? GRID_HORIZONS.indexOf(askedHorizon) : pickOf(st.seed, pal, 'horizon', GRID_HORIZONS.length);
  };
  /** The scheme's colours for the palette `pal`, into the lines' uniforms. */
  const paint = (pal) => {
    const U = st.U;
    gridLook(visit.scheme, pal, visit.look);
    U.near.set(linearOf(visit.look.near, visit.rgb));
    U.far.set(linearOf(visit.look.far, visit.rgb));
    U.sun.set(linearOf(visit.look.sun, visit.rgb));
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
  /** The lines' colours for the palette now, the horizon quad placed ahead of the camera each frame (nothing allocated). */
  const dress = (ctx, frame) => {
    const pal = palOf(frame, ctx.u);
    if (pal[0] !== visit.key0 || pal[1] !== visit.key1) {
      visit.key0 = pal[0];
      visit.key1 = pal[1];
      paint(pal);
    }
    if (visit.mesh) {
      const kind = GRID_HORIZONS[visit.horizon];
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
    fill, // 0.44.0 4.4 hook
    flight: () => gridLine(st.look),
    /** For the checks: the uniforms' values and the ring in hand. */
    probe: () => ({
      flow,
      amp: st.U.amp.value,
      mix: st.U.mix.value,
      pulse: st.U.pulse.value,
      surface: shown.fill ? (surfaceNames('grid')[st.ctx.fill.surface.a] ?? null) : st.look.style,
      scheme: SCHEME_NAMES[visit.scheme] ?? null,
      horizon: GRID_HORIZONS[visit.horizon] ?? null,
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
      visit.scheme = -1;
      visit.horizon = -1;
      visit.key0 = '';
      visit.key1 = '';
      choose(palOf(null, ctx.u));
      // the world made ahead is built on a stage (its world kind `prepared`): its horizon is what the compile made ahead holds, so the
      // build of that seed that follows shows it (the pick reads the eased pair, which moves between the two)
      if (ctx.world?.kind === 'prepared') staged = { seed: st.seed, horizon: visit.horizon };
      else if (staged !== null) {
        if (staged.seed === st.seed) visit.horizon = staged.horizon;
        staged = null;
      }
      if (kept) {
        Object.assign(visit, kept);
        kept = null;
        ctx.scene.add(visit.mesh);
      } else if (GRID_HORIZONS[visit.horizon] !== 'none') makeHorizon(ctx, GRID_HORIZONS[visit.horizon]);
      // the camera, the beacons and the hero stand on the ground the land shows, at the dissolve's live mix
      const mirror = ctx.land?.mirror ?? null;
      if (mirror) {
        const { relief } = st.look;
        const was = mirror.height;
        st.mirror = mirror;
        st.height = was;
        st.squashed = (x, z, oct) => gridHeight(was(x, z, oct), relief, st.mix);
        mirror.height = st.squashed;
        // the beacons choose their places by the settled ground (ease 1), so they keep them while the ground eases
        st.ranked = (x, z, oct) => gridHeight(was(x, z, oct), relief, 1);
        mirror.rankHeight = st.ranked;
        mirror.groundEase = 1;
      }
      ctx.world.vertex = vertex;
      shown.fill = Boolean(ctx.fill?.uniforms && fill) && !fillOff(); // 0.44.0 4.4 hook (the fill's schedule picks the lattices along the flight)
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
      // the scene's seconds (the rig's time: mute stops it, pause slows it); Still and reduced motion stop here
      const now = frame.u?.time ?? 0;
      const dt = level > 0 && lastTime !== null ? clamp(now - lastTime, 0, 0.25) : 0;
      lastTime = now;
      dress(ctx, frame);
      const stilled = Boolean(frame.cues?.mute) || Boolean(frame.cues?.pause);
      flow += dt;
      U.flow.value = flow;
      st.mix = dissolveMix(frame.vj?.journey);
      U.mix.value = st.mix;
      if (st.mirror) st.mirror.groundEase = st.mix; // the beacons stand on the ground as it eases
      U.amp.value = fx ? level : 0;
      // the polar rings circle the centre piece (the camera's way ahead while none shows)
      const hero = ctx.hero;
      // 0.46.0 3.6 hook: the switch between the two eases (a slab enters and leaves), so the rings never snap across the field
      const goalW = hero && hero.hs > 0 ? 1 : 0;
      st.centreW = st.centreW === undefined ? goalW : st.centreW + (goalW - st.centreW) * (1 - Math.exp(-dt * 1.5));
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
      if (ctx?.world?.kind === 'prepared' && ctx.taken !== true) staged = null;
      if (st.mirror && st.mirror.height === st.squashed) st.mirror.height = st.height;
      if (st.mirror && st.mirror.rankHeight === st.ranked) st.mirror.rankHeight = null;
      if (st.mirror) st.mirror.groundEase = 1;
      st.mirror = null;
      st.height = null;
      st.squashed = null;
      st.ranked = null;
      st.stash = null;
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
