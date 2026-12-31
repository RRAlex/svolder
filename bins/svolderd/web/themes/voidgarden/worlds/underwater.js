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
//                        puts it; the cover is lit banks in the scene's colours, streaming up past, over the switch
//
// The mood of a visit (worlds/looks.js `WATER_MOODS`) is a way to light the water, not a hue: three waters over each other, a dark
// sea with strong beams, black water that lives, pale thick water, one ink, or the blue-green sea everyone knows. Its colours are
// roles of the scene's set (`lib.tones`): the deep water one, the water toward the surface another, the light a third, the life
// and the seabed their own again. The visit takes the mood the page showed longest ago (`visitPick`; `underwater:<mood>` forces
// one). Glowing jellyfish drift through the water and bioluminescent flecks flash on the beat events; both are the world's own sprites (they exist while the world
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
  ABYSS_DIM, DIVE_DEPTH, DIVE_RAMP, FLECKS, GRADE, JELLY, PULSE_S, SURFACE_RISE, bubblePosition, createHazeHook, pieceAt, createKelpWindow,
  fleckPosition, jellyPosition, kelpPosition, lifeColour, seabedNode, seabedY, setVary, setWater, surfaceMaterial, varyOf, waterBag, waterOver, KELP,
} from '../tsl/underwater.js';
import {
  ABYSS, ICE, WATERLINE, iceCover, waterColourWith,
} from '../tsl/underwater-fill.js';
import { frameLevel } from '../layers/marks.js';
import { sparkPlay, surfacePlay, weedPlay } from '../tsl/pattern-things.js';
import { patternOn, plays } from '../tsl/pattern.js';
import fill from './fill/underwater.js';
import { blendSurfaces } from './fill-kit.js';
import {
  MOOD_NAMES, SEABED, SEA_BY_SOUND, WATER_MOODS, visitPick, waterLook,
} from './looks.js';
import { ease as smooth } from '../num.js';

/** The share of the surface `k` in the run `s` (`{ a, b, mix }`: this run's surface, the next one's, the blend): 0 to 1. */
const shareOf = (s, k) => (s ? (s.a === k ? 1 - s.mix : 0) + (s.b === k ? s.mix : 0) : 0);
/** The colours a mood writes into the water's uniforms. */
const WATER_COLOURS = Object.freeze(['deep', 'mid', 'light', 'glow', 'fleck', 'weed', 'bed', 'stone', 'absorb']);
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
  // the visit's mood (picked at its build), its roles of the scene's colours, what the mood makes of them
  const visit = {
    mood: null, water: null, life: null, bed: null, look: {}, deep: [0, 0, 0], extras: null, beat: 0, last: null,
    // the camera-level amounts of the fill's surfaces, eased; the share of the deep colour the background keeps
    ice: 0, abyss: 0, split: 0, keep: 1, first: true, pulse: 0, piece: 0,
  };
  /** The land's colour hook for the pair (a, b): its blend of the two surfaces seen through the water (one function for each
   * pair, made once by the kit's table). */
  const pairColour = (c, a, b) => c.fill.hookFor(`underwater:${a}:${b}`,
    () => waterColourWith(c, (uvw) => blendSurfaces(c, fill, { a, b }, uvw)));
  const dropTones = () => { for (const tones of [visit.water, visit.life, visit.bed]) tones?.drop(); };
  /** What a build made, so `dispose` frees exactly it. */
  const dispose = (ctx) => {
    if (!parts) return;
    for (const o of parts.objects) {
      ctx.scene.remove(o);
      if (!o.isSprite) o.geometry?.dispose?.(); // a sprite's geometry is three's, shared by every sprite
      o.material?.dispose?.();
    }
    if (parts.background) ctx.scene.background.copy(parts.background);
    dropTones();
    parts = null;
    post = null;
    wfx = null;
    applied = false;
  };
  /** The mood of a new visit and its colours: the water's, what lives in it, the seabed's. */
  const choose = (ctx, seed) => {
    visit.mood = visitPick(ctx, 'look:sea', MOOD_NAMES, seed, 'underwater:', SEA_BY_SOUND);
    visit.water = ctx.lib.tones(`sea:${seed}`, WATER_MOODS[MOOD_NAMES.indexOf(visit.mood)].spec);
    visit.life = ctx.lib.tones(`sealife:${seed}`, { vivid: 0.4 });
    visit.bed = ctx.lib.tones(`seabed:${seed}`, { ...SEABED, beside: visit.water.hue });
  };
  /** The mood's colours as they are this frame, into the water's uniforms and the scene's background. */
  const paint = (ctx, bag) => {
    const l = waterLook(visit.mood, visit.water, visit.life, visit.bed, visit.look);
    for (let i = 0; i < 3; i++) {
      l.deep[i] *= GRADE.deep;
      l.mid[i] *= GRADE.deep;
      visit.deep[i] = l.deep[i];
    }
    for (const name of WATER_COLOURS) setWater(bag, name, l[name]);
    ctx.scene.background?.set?.(visit.deep[0] * visit.keep, visit.deep[1] * visit.keep, visit.deep[2] * visit.keep);
  };
  /** The camera-level amounts of the run on show (ice, abyss, waterline) eased toward what the kit's `surface` says (the first
   * step of a visit and a still, `frame.whole`, take it; a step with no time keeps them), written into the bag; `keep` is the share of the deep colour the background keeps. */
  const amounts = (ctx, frame, bag) => {
    // a world made ahead (a scratch stage) reads no run: the kit's is the world on show's
    const s = ctx.live === true ? null : ctx.fill?.surface;
    const ease = visit.first || frame.whole === true ? 1 : 1 - Math.exp(-Math.min(0.25, frame.dt ?? 0) * 2.5);
    visit.ice += (shareOf(s, ICE) - visit.ice) * ease;
    visit.abyss += (shareOf(s, ABYSS) - visit.abyss) * ease;
    visit.split += (shareOf(s, WATERLINE) - visit.split) * ease;
    visit.first = false;
    bag.amount.ice.value = visit.ice;
    bag.amount.abyss.value = visit.abyss;
    bag.amount.split.value = visit.split;
    // (the waterline holds the centre piece whole)
    visit.piece = pieceAt(bag, ctx.live === true ? null : ctx.hero?.at ?? null, frame.camera ?? null, ctx.u?.turned?.value ?? null, visit.piece, ease);
    visit.keep = 1 - ABYSS_DIM * visit.abyss;
  };
  /** The mood's colours now, written into the water's uniforms; the beats' flash from the events, falling away between them. */
  const look = (ctx, frame) => {
    const bag = waterBag(ctx.S);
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
    // (the flecks' and the caustics' own beat rests while they play the song's own loop)
    const own = plays('water') ? 1 - patternOn(ctx) : 1;
    bag.beat.value = visit.beat * own;
    bag.pulse.value = visit.pulse * own;
    amounts(ctx, frame, bag);
    paint(ctx, bag);
    if (visit.extras && wfx !== null) for (const o of visit.extras) o.visible = wfx;
  };

  /** The visit's objects: the surface, the bubbles, the kelp (its sprites' `buffer`), and the extras (the jellyfish, the flecks). */
  const makeObjects = (ctx) => {
    const { T, S, lib, sprites, u } = ctx;
    const objects = [];
    const water = plays('water') ? { surface: surfacePlay(ctx), weed: weedPlay(ctx), jelly: sparkPlay(ctx, 'jellies', { voices: ['snare'], n: 4 }), fleck: sparkPlay(ctx, 'flecks', { n: 5 }) } : null;
    const ice = iceCover(ctx);
    // the surface from below, hung over the camera
    const surface = new T.Mesh(new T.PlaneGeometry(SURFACE_SIZE, SURFACE_SIZE), surfaceMaterial(T, S, u, water ? (node, world, dist) => water.surface(ice(node, world, dist), world) : ice));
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
      colour: lib.finish(lifeColour(S, S.mix(waterBag(S).light.node, S.vec3(0.9), 0.4).mul(0.55)), u),
      round: true,
    });
    objects.push(bubbles);
    // the kelp: strands of glowing segments rooted in the seabed
    const buffer = lib.cpuBuffer(KELP.rows * KELP.perRow * KELP.segs, 'vec4');
    const kelp = kelpPosition(S, u, buffer);
    const grown = S.mix(waterBag(S).weed.node, S.mix(waterBag(S).glow.node, S.vec3(0.9), 0.3), kelp.s.mul(kelp.s)).mul(S.float(0.35).add(kelp.s.mul(0.5)));
    const weed = water ? water.weed(grown, S.cameraPosition.z.sub(kelp.node.z), kelp.s) : grown;
    const strands = sprites.make({
      count: KELP.rows * KELP.perRow * KELP.segs,
      position: { element: () => kelp.node },
      size: { element: () => S.clamp(S.float(13).mul(S.float(1.15).sub(kelp.s)).mul(S.float(0.7).add(kelp.phase.mul(0.5))), 3, 14) },
      mode: 'px',
      colour: lib.finish(lifeColour(S, weed), u),
      round: true,
    });
    lib.freeWith(strands.material, buffer);
    objects.push(strands);
    // the jellyfish: a bell and its tentacle dots, pulsing in the mood's glow
    const bag = waterBag(S);
    const jelly = jellyPosition(S, u);
    const bell = jelly.part.equal(0);
    // (a jellyfish that is struck fills with the pattern's light, the bell most)
    const shine = bag.glow.node.mul(S.select(bell, jelly.pulse.mul(0.25).add(0.85), S.float(0.5).sub(jelly.part.mul(0.09))));
    const jolt = water ? S.varying(water.jelly(jelly.scale)) : null;
    const swarm = sprites.make({
      count: JELLY.count * JELLY.parts,
      position: { element: () => jelly.node },
      size: { element: () => { const size = S.select(bell, S.float(24).add(jelly.scale.mul(14)).add(jelly.pulse.mul(4)), S.float(8).sub(jelly.part.mul(1.2))); return jolt ? size.mul(jolt.w.mul(0.25).add(1)) : size; } },
      mode: 'px',
      colour: lib.finish(lifeColour(S, jolt ? S.mix(shine.mul(water.jelly.back), jolt.xyz.mul(S.select(bell, S.float(2), S.float(1.2))), jolt.w.mul(0.85).min(1)) : shine), u),
      round: true,
    });
    objects.push(swarm);
    // the flecks: points that light, the more of them the stronger the beat
    const fleck = fleckPosition(S, u);
    const flare = water ? S.varying(water.fleck(fleck.phase)) : null;
    const own = S.smoothstep(fleck.gate.mul(0.8), fleck.gate.mul(0.8).add(0.25), bag.beat);
    const lit = flare ? S.max(own, flare.w) : own;
    const sparks = sprites.make({
      count: FLECKS,
      position: { element: () => fleck.node },
      size: { element: () => S.float(2).add(lit.mul(3.5)) },
      mode: 'px',
      colour: lib.finish(lifeColour(S, (flare ? S.mix(bag.fleck.node, flare.xyz.mul(1.5), flare.w.min(1)) : bag.fleck.node).mul(S.float(0.1).add(S.sin(u.time.mul(0.9).add(fleck.phase.mul(6.28))).mul(0.04)).add(lit.mul(1.3)))), u),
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
      flightX: (z) => (terrain.ground?.flightX ?? terrain.riverX)(z),
      flightY: () => -1.5,
      groundY: (z) => (terrain.ground?.groundY ? terrain.ground.groundY(z) : 0),
      floorAt: (x, z) => seabedY(terrain.height(x, z, 4)),
    }),
    build(ctx, seed) {
      dispose(ctx);
      const bag = waterBag(ctx.S);
      hooks.vertex ??= (p) => seabedNode(ctx.S, p);
      hooks.vertex.dry = true; // the land makes a river-less ground for the sea (layers/land.js)
      hooks.colour ??= (c) => waterOver(ctx.S, ctx.u, () => c.rgb);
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
      visit.beat = 0;
      visit.last = null;
      visit.ice = 0;
      visit.abyss = 0;
      visit.split = 0;
      visit.piece = 0;
      visit.keep = 1;
      visit.first = true;
      visit.pulse = 0;
      setVary(bag, varyOf(seed));
      choose(ctx, seed);
      paint(ctx, bag);
    },
    /** The world made ahead on `stage` is about to be built for real: what it compiled leaves the stage for that build. */
    handOver(stage) {
      if (!parts) return;
      const { objects, surface, buffer, extras } = parts;
      kept = { objects, surface, buffer, extras };
      for (const o of objects) stage.scene.remove(o);
      dropTones();
      parts = null;
    },
    /** For the checks: the visit's mood and colours. */
    probe: () => ({ name: visit.mood, look: visit.look }),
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
