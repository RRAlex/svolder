/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The underwater world, reachable with `?vg-debug=world:underwater` and by diving into the river (`dive`): the land's
// own river-less ground sunk to a seabed under a far surface seen from below, kelp strands rooted in it, bubbles
// rising, the water's colour on everything, and, while the budget's `wfx` allows, a pass of its own (haze, ripples
// of light, shafts). The sky, the river and the trees give way to the surface, the kelp and the bubbles. The module's contract is
// worlds/index.js's. What it keeps lives in the factory's closure.
//
//   createUnderwater()   the module
//   diveMove             the dive's move of the camera (vj/journey.js `MOVES.dive`): the camera dips and the view
//                        tips down and the move is nothing at both ends, so the camera is where each world's rig
//                        puts it; the cover is the sea's green over the switch
//
// The mood of a visit (worlds/looks.js: teal, violet, amber, midnight, kelp, red) is a function of the seed and the track's
// palette (`underwater:<mood>` forces one): the water's colours, the light that falls through it, the jellyfish's glow, the
// flecks' and the seabed's caustics are the mood's turned toward the palette's. Glowing jellyfish drift through the
// water and bioluminescent flecks flash on the beat events; both are the world's own sprites (they exist while the world
// shows and follow the budget's `wfx`), their light a few uniforms the module writes in place.
//
// The fill (worlds/fill/underwater.js) gives the seabed six surfaces that change along the flight (sand, rock, coral, ice,
// the abyss, the waterline): the land's colour hook is the pair on show's blend, seen through the water (a hook for each pair,
// made once by the kit), and three camera-level amounts follow the run (the kit's `surface`): the ice sheet over the camera
// (the surface plane's), the dark of the abyss (the deep colour, the surface's light and the background) and the view cut at
// the waterline (the haze pass's air, only while `wfx` allows it). The amounts ease toward what the run says.
//
// The land's hooks are the seabed (`vertex`) and the water's colour (`colour`); the post hook is set at the build when
// the last visit's `wfx` allowed it (the first visit counts as allowed) and the first frame corrects it when `wfx` says
// otherwise (the plain render without it: the body does not depend on `wfx`). The kelp is the world's own
// (glowing strands in a window of rows that follows the camera) and replaces the trees: the flora layer is hidden.

import {
  ABYSS_DIM, DIVE_DEPTH, DIVE_RAMP, FLECKS, GRADE, JELLY, PULSE_S, SURFACE_RISE, WATER_DEEP, bubblePosition, createHazeHook, createKelpWindow,
  fleckPosition, jellyPosition, kelpPosition, lifeColour, seabedNode, seabedY, setVary, setWater, surfaceMaterial, varyOf, waterBag, waterColour, KELP,
} from '../tsl/underwater.js';
import {
  ABYSS, ICE, WATERLINE, iceCover, waterColourWith,
} from '../tsl/underwater-fill.js';
import { frameLevel } from '../layers/marks.js';
import fill from './fill/underwater.js';
import { blendSurfaces } from './fill-kit.js';
import {
  MOOD_NAMES, WATER_MOODS, askedWord, linearOf, palOf, pickOf, waterLook,
} from './looks.js';

const smooth = (k) => k * k * (3 - 2 * k);
/** The share of the surface `k` in the run `s` (`{ a, b, mix }`: this run's surface, the next one's, the blend): 0 to 1. */
const shareOf = (s, k) => (s ? (s.a === k ? 1 - s.mix : 0) + (s.b === k ? s.mix : 0) : 0);
const BUBBLES = 240;
export const SURFACE_SIZE = 640;

/** The dive: dip by `DIVE_DEPTH` at the middle (a bell, 0 at both ends) and tip the view down by half as much. Before
 * the switch (k 0.5) the dip is held down until the cover is up (`DIVE_RAMP`): the full depth only under it. */
export function diveMove(pose, k) {
  const ramp = k >= DIVE_RAMP.to ? 1 : smooth(Math.max(0, (k - DIVE_RAMP.from) / (DIVE_RAMP.to - DIVE_RAMP.from)));
  const bell = smooth(Math.sin(Math.PI * Math.min(Math.max(k, 0), 1))) * ramp;
  pose.y -= DIVE_DEPTH * bell;
  pose.lookY -= DIVE_DEPTH * 0.5 * bell;
}

export const createUnderwater = () => {
  let parts = null;
  // the objects of the twin made ahead, for the build that follows
  let kept = null;
  let post = null;
  let wfx = null;
  let applied = false;
  let identity = null; // the post slot as the runtime reset it (worlds/index.js imports this module, so it cannot import IDENTITY)
  const hooks = {};
  // the visit's mood (picked at its first frame, from the seed and the palette then), the colours it made
  const visit = {
    mood: -1, key0: '', key1: '', look: {}, rgb: [0, 0, 0], deep: [0, 0, 0], extras: null, beat: 0, last: null,
    // the camera-level amounts of the fill's surfaces, eased; the share of the deep colour the background keeps
    ice: 0, abyss: 0, split: 0, keep: 1, first: true, pulse: 0,
  };
  /** The land's colour hook for the pair (a, b): its blend of the two surfaces seen through the water (one function for each
   * pair, made once by the kit's table). */
  const pairColour = (c, a, b) => c.fill.hookFor(`underwater:${a}:${b}`,
    () => waterColourWith(c, (uvw) => blendSurfaces(c, fill, { a, b }, uvw)));
  /** What a build made, so `dispose` frees exactly it. */
  const dispose = (ctx) => {
    if (!parts) return;
    for (const o of parts.objects) {
      ctx.scene.remove(o);
      if (!o.isSprite) o.geometry?.dispose?.(); // a sprite's geometry is three's, shared by every sprite // 0.44.0 1.4 hook
      o.material?.dispose?.();
    }
    if (parts.background) ctx.scene.background.copy(parts.background);
    parts = null;
    post = null;
    wfx = null;
    applied = false;
  };
  /** The mood of a new visit: the address's word, else the pick from the seed and the palette (once a visit, not a step). */
  const choose = (pal) => {
    const asked = askedWord(globalThis.location?.search, 'underwater:', MOOD_NAMES);
    visit.mood = asked ? MOOD_NAMES.indexOf(asked) : pickOf(parts.seed, pal, 'water', WATER_MOODS.length);
  };
  /** The mood's colours for the palette `pal` into the water's uniforms and the scene's background (when the pair changes). */
  const paint = (ctx, pal, bag) => {
    waterLook(visit.mood, pal, visit.look);
    const l = visit.look;
    linearOf(l.deep, visit.rgb);
    for (let i = 0; i < 3; i++) visit.rgb[i] *= GRADE.deep;
    setWater(bag, 'deep', visit.rgb);
    setWater(bag, 'light', linearOf(l.light, visit.rgb));
    setWater(bag, 'glow', linearOf(l.glow, visit.rgb));
    setWater(bag, 'fleck', linearOf(l.fleck, visit.rgb));
    setWater(bag, 'absorb', l.absorb);
    linearOf(l.deep, visit.rgb);
    for (let i = 0; i < 3; i++) visit.rgb[i] *= GRADE.deep;
    visit.deep[0] = visit.rgb[0];
    visit.deep[1] = visit.rgb[1];
    visit.deep[2] = visit.rgb[2];
    ctx.scene.background?.set?.(visit.rgb[0] * visit.keep, visit.rgb[1] * visit.keep, visit.rgb[2] * visit.keep);
  };
  /** The camera-level amounts of the run on show (ice, abyss, waterline) eased toward what the kit's `surface` says (the first
   * step of a visit, and a step with no time, take it), written into the bag; the background keeps the deep colour's share. */
  const amounts = (ctx, frame, bag) => {
    // a world made ahead (a scratch stage) reads no run: the kit's is the world on show's
    const s = ctx.live === true ? null : ctx.fill?.surface;
    const ease = visit.first || !frame.dt ? 1 : 1 - Math.exp(-Math.min(0.25, frame.dt) * 2.5);
    visit.ice += (shareOf(s, ICE) - visit.ice) * ease;
    visit.abyss += (shareOf(s, ABYSS) - visit.abyss) * ease;
    visit.split += (shareOf(s, WATERLINE) - visit.split) * ease;
    visit.first = false;
    bag.amount.ice.value = visit.ice;
    bag.amount.abyss.value = visit.abyss;
    bag.amount.split.value = visit.split;
    const keep = 1 - ABYSS_DIM * visit.abyss;
    if (Math.abs(keep - visit.keep) > 0.002) {
      visit.keep = keep;
      ctx.scene.background?.set?.(visit.deep[0] * keep, visit.deep[1] * keep, visit.deep[2] * keep);
    }
  };
  /** The mood (picked once for the visit) and its colours for the palette now: written into the water's uniforms when the
   * pair changes; the beats' flash from the events, falling away between them. */
  const look = (ctx, frame) => {
    const pal = palOf(frame, ctx.u);
    if (visit.mood < 0) choose(pal);
    const bag = waterBag(ctx.S);
    if (pal[0] !== visit.key0 || pal[1] !== visit.key1) {
      visit.key0 = pal[0];
      visit.key1 = pal[1];
      paint(ctx, pal, bag);
    }
    const level = frameLevel(frame);
    const now = frame.u?.time ?? 0;
    const dt = visit.last === null ? 0 : Math.min(0.25, Math.max(0, now - visit.last));
    visit.last = now;
    visit.beat *= Math.exp(-dt * 2.6);
    visit.pulse = Math.max(0, visit.pulse - dt / PULSE_S);
    if (level > 0 && frame.events && !frame.cues?.mute && !frame.cues?.pause) {
      for (const e of frame.events) {
        if (e.type === 'beat') visit.beat = Math.max(visit.beat, level * ((e.beat | 0) % 4 === 0 ? 1 : 0.6));
        else if (e.type === 'kick') visit.pulse = level;
      }
    }
    if (level === 0 || wfx === false) visit.beat = 0;
    if (level === 0) visit.pulse = 0;
    bag.beat.value = visit.beat;
    bag.pulse.value = visit.pulse;
    amounts(ctx, frame, bag);
    if (visit.extras && wfx !== null) for (const o of visit.extras) o.visible = wfx;
  };

  /** The visit's objects: the surface, the bubbles, the kelp (its sprites' `buffer`), and the extras (the jellyfish, the flecks). */
  const makeObjects = (ctx) => {
    const { T, S, lib, sprites, u } = ctx;
    const objects = [];
    // the surface from below, hung over the camera
    const surface = new T.Mesh(new T.PlaneGeometry(SURFACE_SIZE, SURFACE_SIZE), surfaceMaterial(T, S, u, iceCover(ctx)));
    surface.rotation.x = Math.PI / 2;
    surface.frustumCulled = false;
    objects.push(surface);
    // the bubbles: a box of sprites around the camera, a place that is a function of the clock
    const where = bubblePosition(S, u);
    const bubbles = sprites.make({
      count: BUBBLES,
      position: { element: () => where.node },
      size: { element: () => S.clamp(S.float(2).add(where.size.mul(9)), 1.5, 11) },
      mode: 'px',
      colour: lib.finish(lifeColour(S, S.vec3(0.55, 0.95, 1).mul(0.55)), u),
      round: true,
    });
    objects.push(bubbles);
    // the kelp: strands of glowing segments rooted in the seabed
    const buffer = lib.cpuBuffer(KELP.rows * KELP.perRow * KELP.segs, 'vec4');
    const kelp = kelpPosition(S, u, buffer);
    const strands = sprites.make({
      count: KELP.rows * KELP.perRow * KELP.segs,
      position: { element: () => kelp.node },
      size: { element: () => S.clamp(S.float(13).mul(S.float(1.15).sub(kelp.s)).mul(S.float(0.7).add(kelp.phase.mul(0.5))), 3, 14) },
      mode: 'px',
      colour: lib.finish(lifeColour(S, S.mix(S.vec3(0.05, 0.5, 0.3), S.mix(u.colA, S.vec3(0.7, 1, 0.8), 0.5), kelp.s).mul(S.float(0.35).add(kelp.s.mul(0.5)))), u),
      round: true,
    });
    objects.push(strands);
    // the jellyfish: a bell and its tentacle dots, pulsing in the mood's glow
    const bag = waterBag(S);
    const jelly = jellyPosition(S, u);
    const bell = jelly.part.equal(0);
    const swarm = sprites.make({
      count: JELLY.count * JELLY.parts,
      position: { element: () => jelly.node },
      size: { element: () => S.select(bell, S.float(24).add(jelly.scale.mul(14)).add(jelly.pulse.mul(4)), S.float(8).sub(jelly.part.mul(1.2))) },
      mode: 'px',
      colour: lib.finish(lifeColour(S, bag.glow.node.mul(S.select(bell, jelly.pulse.mul(0.25).add(0.85), S.float(0.5).sub(jelly.part.mul(0.09))))), u),
      round: true,
    });
    objects.push(swarm);
    // the flecks: points that light, the more of them the stronger the beat
    const fleck = fleckPosition(S, u);
    const lit = S.smoothstep(fleck.gate.mul(0.8), fleck.gate.mul(0.8).add(0.25), bag.beat);
    const sparks = sprites.make({
      count: FLECKS,
      position: { element: () => fleck.node },
      size: { element: () => S.float(2).add(lit.mul(3.5)) },
      mode: 'px',
      colour: lib.finish(lifeColour(S, bag.fleck.node.mul(S.float(0.1).add(S.sin(u.time.mul(0.9).add(fleck.phase.mul(6.28))).mul(0.04)).add(lit.mul(1.3)))), u),
      round: true,
    });
    objects.push(sparks);
    return { objects, surface, buffer, extras: [swarm, sparks] };
  };

  return Object.freeze({
    name: 'underwater',
    off: Object.freeze(['sky', 'river', 'flora']),
    journey: Object.freeze({ from: 'ground', kind: 'dive' }),
    fill,
    // the seabed's top at a place: the fill's pieces stand on it (the journey's camera stays over the land, which is never lower);
    // groundY is the ground's own (unsunk) mean level: it only feeds the look; the camera's floor is the rig's, over max(land, 0)
    flight: (terrain) => ({
      flightX: (z) => (terrain.ground?.flightX ?? terrain.riverX)(z), // 0.43.0 2.2a hook
      flightY: () => -1.5,
      groundY: (z) => (terrain.ground?.groundY ? terrain.ground.groundY(z) : 0),
      floorAt: (x, z) => seabedY(terrain.height(x, z, 4)),
    }),
    build(ctx, seed) {
      dispose(ctx);
      const bag = waterBag(ctx.S);
      hooks.vertex ??= (p) => seabedNode(ctx.S, p);
      hooks.vertex.dry = true; // 0.46.0 4.5 hook: the land makes a river-less ground for the sea (layers/land.js)
      hooks.colour ??= (c) => waterColour(ctx.S, ctx.u, c);
      hooks.post ??= createHazeHook(ctx.S, ctx.u);
      post = hooks.post;
      identity = ctx.world.post;
      ctx.world.vertex = hooks.vertex;
      if (ctx.fill?.uniforms) {
        // the visit starts on the schedule's first pair (a forced surface: that one), the kit wires each next pair
        const first = ctx.fill.initialPair('underwater', seed);
        ctx.world.colour = pairColour(ctx, first.a, first.b);
        ctx.world.fillWire = { colour: (a, b) => pairColour(ctx, a, b) };
      } else {
        ctx.world.colour = hooks.colour;
      }
      const made = kept ?? makeObjects(ctx);
      kept = null;
      const { objects } = made;
      visit.extras = made.extras;
      for (const o of visit.extras) o.visible = false;
      for (const o of objects) ctx.scene.add(o);
      const background = ctx.scene.background?.clone ? ctx.scene.background.clone() : null;
      if (ctx.scene.background?.set) ctx.scene.background.set(...WATER_DEEP);
      const terrain = ctx.terrain;
      parts = {
        ...made, window: createKelpWindow(), seed, background,
        // the strands' ground and line, made once (a step makes no closure)
        height: (x, z) => terrain.height(x, z, 4),
        line: (z) => terrain.flightX(z),
      };
      wfx = null;
      // the haze is in force from the build unless the last visit gave `wfx` up, so the first frame rarely swaps it
      applied = hooks.wfx !== false;
      if (applied) ctx.world.post = post;
      visit.mood = -1;
      visit.key0 = '';
      visit.key1 = '';
      visit.beat = 0;
      visit.last = null;
      visit.ice = 0;
      visit.abyss = 0;
      visit.split = 0;
      visit.keep = 1;
      visit.first = true;
      visit.pulse = 0;
      setVary(bag, varyOf(seed));
      setWater(bag, 'deep', linearOf(WATER_DEEP, visit.rgb));
      visit.deep[0] = WATER_DEEP[0];
      visit.deep[1] = WATER_DEEP[1];
      visit.deep[2] = WATER_DEEP[2];
    },
    /** The world made ahead on `stage` is about to be built for real: what it compiled leaves the stage for that build. */
    handOver(stage) {
      if (!parts) return;
      const { objects, surface, buffer, extras } = parts;
      kept = { objects, surface, buffer, extras };
      for (const o of objects) stage.scene.remove(o);
      parts = null;
    },
    /** For the checks: the visit's mood and colours. */
    probe: () => ({ mood: visit.mood, name: WATER_MOODS[visit.mood]?.name ?? null, look: visit.look }),
    update(ctx, frame) {
      if (!parts) return;
      wfx ??= frame.wfx !== false;
      look(ctx, frame);
      const c = frame.cam;
      parts.surface.position.set(c.x, c.y + SURFACE_RISE, c.z);
      if (parts.window.update(c.z, parts.seed, parts.height, parts.line)) ctx.lib.upload(parts.buffer, parts.window.sprites);
      hooks.wfx = wfx;
      if (wfx !== applied) {
        applied = wfx;
        const hook = wfx ? post : identity;
        ctx.world.post = ctx.atmo ? ctx.atmo.compose(hook) : hook;
        ctx.chain?.applyWorld?.();
      }
    },
    dispose,
  });
};
