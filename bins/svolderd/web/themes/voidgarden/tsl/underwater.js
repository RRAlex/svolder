/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The underwater world's maths and shader nodes (worlds/underwater.js builds the world from them): the seabed (the
// land's own river-less ground sunk under the water), the kelp strands the camera swims through, the water's colour
// on the land, the far surface seen from below, the bubbles, and the haze and light shafts of the world's own post pass.
//
//   SEABED, seabedY(y)      the land's height `y` as the seabed has it: the land's own relief (never below the water
//                           line before the sink), the whole ground sunk by `SEABED.drop` (`seabedNode(S, p)` is the
//                           same on a position node)
//   SURFACE_RISE            how far above the camera the far surface hangs (it follows the camera in x and z)
//   GRADE                   the darker grade: the shares the deep colour, the land's lit colour and the life keep
//   lifeColour(S, colour)   a sprite's or glint's colour node under the grade
//   DIVE_DEPTH              the dive's deepest dip of the camera (vj/journey.js's move, worlds/underwater.js)
//   KELP                    the strand window's numbers (rows of strands along the flight, how far they reach)
//   kelpRow(seed, row, out, at, height, line)
//                           the strands of row `row` into `out` (x, root y, z, phase for each), pure in the seed
//   createKelpWindow()      `{ buffer, sprites, update(camZ, seed, height, line) -> boolean }`: the rows within reach
//                           of the camera, each placed when it comes into reach; `buffer` is the strands (x, y, z,
//                           phase), `sprites` the same expanded to one entry for each segment of each strand (x, y, z,
//                           segment + phase) for the shader; `update` writes in place and says whether it did
//   waterColour(S, u, colour)   the land's colour seen through the water: absorption by distance, a haze toward the
//                           water's colour, caustic light on the seabed
//   waterOver(S, u, own)    the same for a colour that is dear to work out (`own` gives it): asked for only where the water shows any of it
//   surfaceMaterial(T, S, u, cover)  the surface from below: a bright window straight up, dark water outside it; `cover(node,
//                           world, dist)` (the ice sheet) may change what it shows; the abyss dims it
//   bubblePosition(S, u)    the bubbles' place node (stateless: a function of the instance and the clock)
//   kelpPosition(S, u, buffer)  the kelp segments' place node
//   hazeKeep(S, full)       the haze's share under a full-frame hit (1 - full)
//   waterlineOf(...), pieceAt(...)   the split view's waterline and the drop it holds the centre piece in; where the piece is, written each frame
//   createHazeHook(S, u)    `(texture, full) => node`: the picture rippled by travelling light, tinted, hazed, with shafts
//                           from the surface (`screenUV` is y down: the surface is at the top, y = 0), and, while the
//                           bag's `amount.split` is up, the air above a wavy waterline over the top of the view
//   deepOf(S)               the deep colour as the visit has it now (dimmed toward black by the bag's `amount.abyss`)
//   ABYSS_DIM               the share of the deep colour and the surface's light the abyss takes away
//   varyOf(seed), setVary(bag, v)   what differs by visit: the caustic nets' scale and turn, the shafts' ray count
// The bag's `amount` holds three camera-level amounts, 0 to 1: `ice` (the sheet overhead), `abyss` (the dark) and `split`
// (the waterline view); the world writes them from the fill's run on show.

import { hashStr, mulberry } from '../rng.js';
import { uprightOf } from './upright.js';
import { sstOf } from './lib.js';
import { mod as modOf } from '../num.js';

/** The seabed's number: the whole ground sinks by `drop` under the water line. */
export const SEABED = Object.freeze({ drop: 4 });
export const SURFACE_RISE = 48;
/** The darker grade of the sea: the share kept of each mood's deep colour (`deep`), of the land's colour in the light (`lit`)
 * and of the life's (the sprites and the glints: `life`), so nothing in the sea stays at the old level while the water goes
 * down. */
export const GRADE = Object.freeze({ deep: 0.5, lit: 0.4, life: 0.4 });
/** How long a kick's caustic pulse takes to fall away (seconds). */
export const PULSE_S = 0.8;
/** The caustic nets' scale range, and the shafts' ray frequency (the base 23 is the first look's; a visit takes `lo` to `hi`). */
export const VARY = Object.freeze({ scale: [0.8, 1.35] });
export const RAYS = Object.freeze({ base: 23, lo: 17, hi: 31 });
export const DIVE_DEPTH = 6;
export const DIVE_RAMP = Object.freeze({ from: 0.2, to: 0.5 });

/** A colour node of the sea's life (a sprite, a glint) under the grade. */
export const lifeColour = (S, colour) => colour.mul(GRADE.life);

/** The water the waterline's view holds round the centre piece: how much wider than the piece's own size it is, and the most of the picture's height
 * its radius takes. */
export const PIECE_WIDE = 1.5;
export const PIECE_MOST = 0.36;

/** The deep colour the scene's background is and everything far fades to (the land, the surface plane). */
export const WATER_DEEP = Object.freeze([0.006, 0.065, 0.085]);
/** The distances (from the camera) over which the land fades to the deep colour: a soft depth fog. */
export const FADE = Object.freeze({ from: 60, to: 260 });
/** The far surface's own fog (its shimmer reads farther than the land does, and is gone before the plane's edge). */
export const SURFACE_FADE = Object.freeze({ from: 140, to: 310 });

/** The land's height `y` as the seabed has it: the land's own (the water line under it is the floor of the flats),
 * sunk by `SEABED.drop`, so it is never above max(land, 0), the rig's own floor. */
export const seabedY = (y) => Math.max(y, 0) - SEABED.drop;

/** `seabedY` on a position node: the same, in TSL. */
export const seabedNode = (S, p) => {
  const { vec3, max } = S;
  return vec3(p.x, max(p.y, 0).sub(SEABED.drop), p.z);
};

export const KELP = Object.freeze({
  rows: 40, perRow: 4, rowStep: 4.5, ahead: 150, behind: 30, spread: 46, segs: 6, minHeight: 3, heightRange: 5,
});
const STRANDS = KELP.rows * KELP.perRow;

/** An integer hash of (a, b, c) to [0, 1): no object, no closure. */
export const hash3 = (a, b, c) => {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** The strands of row `row` of the seed's kelp into `out` from index `at` (four floats each): x about the flight
 * line, the seabed's height at the root (less a little, to bed it in), z, a phase 0 to 1. */
export function kelpRow(seed, row, out, at, height, line) {
  const s = Math.floor(seed * 100);
  for (let j = 0; j < KELP.perRow; j++) {
    const z = (row + hash3(s, row, j * 4 + 1)) * KELP.rowStep;
    const x = line(z) + (hash3(s, row, j * 4 + 2) - 0.5) * 2 * KELP.spread;
    const o = at + j * 4;
    out[o] = x;
    out[o + 1] = seabedY(height(x, z)) - 0.4;
    out[o + 2] = z;
    out[o + 3] = hash3(s, row, j * 4 + 3) * 0.999;
  }
}

/** The kelp the camera swims through: `KELP.rows` rows of strands along z, the row of a place the same whichever way
 * the camera came, so a window is a function of the seed and where the camera is. */
export function createKelpWindow() {
  const buffer = new Float32Array(STRANDS * 4);
  const sprites = new Float32Array(STRANDS * KELP.segs * 4);
  const loaded = new Int32Array(KELP.rows).fill(-2147483648);
  let seeded = null;
  return {
    buffer,
    sprites,
    update(camZ, seed, height, line) {
      if (seed !== seeded) {
        loaded.fill(-2147483648);
        seeded = seed;
      }
      const lo = Math.floor((camZ - KELP.ahead) / KELP.rowStep);
      const hi = lo + KELP.rows - 1;
      let changed = false;
      for (let row = lo; row <= hi; row++) {
        const slot = modOf(row, KELP.rows);
        if (loaded[slot] === row) continue;
        kelpRow(seed, row, buffer, slot * KELP.perRow * 4, height, line);
        for (let j = 0; j < KELP.perRow; j++) {
          const from = (slot * KELP.perRow + j) * 4;
          for (let g = 0; g < KELP.segs; g++) {
            const to = ((slot * KELP.perRow + j) * KELP.segs + g) * 4;
            sprites[to] = buffer[from];
            sprites[to + 1] = buffer[from + 1];
            sprites[to + 2] = buffer[from + 2];
            sprites[to + 3] = g + buffer[from + 3];
          }
        }
        loaded[slot] = row;
        changed = true;
      }
      return changed;
    },
  };
}

/** The water's colours of the visit, as uniforms made once for a namespace `S` (a mount): `deep` the colour the distance
 * fades to, `mid` the water's toward the surface and to one side, `light` the light that falls through the surface,
 * `glow` the jellyfish's, `fleck` the bioluminescence's, `weed` the kelp's, `bed` and `stone` the seabed's
 * (linear RGB, written with `setWater`), `absorb` the rate each channel is lost with the distance, `beat` 0 to 1 (the
 * flecks' flash: a beat event sets it, the world's update lets it fall), `pulse` 0 to 1 (the seabed's caustics: a kick
 * event sets it, it falls in `PULSE_S`), `amount` the three camera-level amounts of the
 * fill's surfaces (`ice`, `abyss`, `split`, uniforms the world writes), `piece` where the centre piece is on the level
 * picture and how large (y down, `r` in heights of it, 0: none; `pieceAt`). Each colour is three float uniforms so no
 * vector type is needed here. */
const bags = new WeakMap();
const INITIAL = {
  deep: WATER_DEEP, mid: [0.02, 0.2, 0.24], light: [0.4, 0.9, 0.8], glow: [0.5, 0.9, 1], fleck: [0.3, 1, 0.8], absorb: [1.7, 0.75, 0.4],
  weed: [0.1, 0.6, 0.35], bed: [0.62, 0.5, 0.3], stone: [0.36, 0.3, 0.22],
};
export function waterBag(S) {
  let bag = bags.get(S);
  if (bag) return bag;
  bag = {
    beat: S.uniform(0), pulse: S.uniform(0), vary: { scale: S.uniform(1), cos: S.uniform(1), sin: S.uniform(0), rays: S.uniform(RAYS.base) },
    amount: { ice: S.uniform(0), abyss: S.uniform(0), split: S.uniform(0) },
    piece: { x: S.uniform(0.5), y: S.uniform(2), r: S.uniform(0), share: 1 }, // (`share`: of the size it should have, a plain number)
  };
  for (const [name, v] of Object.entries(INITIAL)) {
    const r = S.uniform(v[0]);
    const g = S.uniform(v[1]);
    const b = S.uniform(v[2]);
    bag[name] = { r, g, b, node: S.vec3(r, g, b) };
  }
  bags.set(S, bag);
  return bag;
}

/** What differs from one visit to the next in the light: the caustic nets' scale and turn, the shafts' ray count (the
 * frequency of the rays across the view, `RAYS`), pure in the seed. */
export function varyOf(seed) {
  const r = mulberry(hashStr(`light:${seed}`));
  return { scale: VARY.scale[0] + r() * (VARY.scale[1] - VARY.scale[0]), turn: r() * Math.PI * 2, rays: RAYS.lo + Math.round(r() * (RAYS.hi - RAYS.lo)) };
}

/** Write a visit's `varyOf` into the bag. */
export function setVary(bag, v) {
  bag.vary.scale.value = v.scale;
  bag.vary.cos.value = Math.cos(v.turn);
  bag.vary.sin.value = Math.sin(v.turn);
  bag.vary.rays.value = v.rays;
}

/** Write the colour `name` of the bag (`rgb`, three numbers). */
export function setWater(bag, name, rgb) {
  const c = bag[name];
  c.r.value = rgb[0];
  c.g.value = rgb[1];
  c.b.value = rgb[2];
}

/** The most the abyss dims the deep colour and the surface's light (a share of them). */
export const ABYSS_DIM = 0.89;
const dimmed = (S, colour) => colour.mul(S.float(1).sub(waterBag(S).amount.abyss.mul(ABYSS_DIM)));
const deep = (S) => dimmed(S, waterBag(S).deep.node);
export const deepOf = deep;
/** How much water lies before a place `dist` units off: next to none close by, nearly all of `dist` far off, so what is near the
 * camera stands clear in its own colours. */
const CLEAR = 30;
const waterBefore = (dist) => dist.mul(dist).div(dist.add(CLEAR));
/** Where the water below the horizon turns from the other water's colour (nearer) to the deep one (units). */
const TURN = Object.freeze({ from: 35, to: 150 });
/** The water far off along the way from the eye to a fragment: the deep colour at the horizon (the background's), the other water's
 * toward the surface and in the middle distance, so the depth carries both. */
const farWater = (S, world, dist) => {
  const up = world.sub(S.cameraPosition).y.div(S.max(dist, 0.01));
  const near = S.float(1).sub(S.smoothstep(TURN.from, TURN.to, dist)).mul(0.8);
  return dimmed(S, S.mix(waterBag(S).deep.node, waterBag(S).mid.node, S.max(S.smoothstep(0.03, 0.55, up), near)));
};
const light = (S) => waterBag(S).light.node;

/** A thin bright line where `x` is near a multiple of pi: the ridge of a caustic net. */
const ridge = (S, x) => S.pow(S.float(1).sub(S.abs(S.sin(x))), 7);

/** The caustic light of a seabed place (`wx`, `wz`) at the clock `t`: two warped nets of fine bright filaments, a coarse
 * and a fine one, bright where the lines cross; a node of 0 to about 1. */
export function causticNet(S, x, z, t) {
  const { sin } = S;
  // the visit's own scale and turn of the nets
  const { vary } = waterBag(S);
  const wx = x.mul(vary.cos).sub(z.mul(vary.sin)).mul(vary.scale);
  const wz = x.mul(vary.sin).add(z.mul(vary.cos)).mul(vary.scale);
  const qx = wx.mul(0.8).add(sin(wz.mul(0.7).add(t.mul(0.5))).mul(1.1));
  const qz = wz.mul(0.8).add(sin(wx.mul(0.6).sub(t.mul(0.4))).mul(1.1));
  const r1 = ridge(S, qx.add(qz.mul(0.5)).mul(2.1).add(t.mul(0.3)));
  const r2 = ridge(S, qz.sub(qx.mul(0.4)).mul(2.3).sub(t.mul(0.35)));
  const f1 = ridge(S, qx.mul(2.7).add(qz.mul(1.9)).sub(t.mul(0.6)));
  const f2 = ridge(S, qz.mul(2.9).sub(qx.mul(1.6)).add(t.mul(0.5)));
  const coarse = r1.mul(r2).mul(2.2).add(r1.add(r2).mul(0.18));
  const fine = f1.mul(f2).mul(1.4).add(f1.add(f2).mul(0.08));
  return coarse.add(fine.mul(0.55));
}

/** The land's colour `colour` (a node) seen through the water at a fragment: red goes first with the distance, the
 * rest toward the deep colour in a soft fog, the seabed lit by caustic filaments that a kick's pulse brightens; `grade`
 * is the grade's lit share (the checks pass another). */
export function waterColour(S, u, colour, grade = GRADE) {
  const {
    Fn, If, vec3, vec4, float, mix, exp, pow, max, length, smoothstep, positionWorld, cameraPosition, clamp: clampNode, sin,
  } = S;
  return Fn(() => {
    const world = positionWorld;
    const rgb = colour.rgb.toVar();
    const dist = length(world.sub(cameraPosition));
    const bag = waterBag(S);
    const absorb = exp(waterBefore(dist).mul(-0.012).mul(bag.absorb.node));
    const t = u.time;
    const depthShare = clampNode(world.y.negate().mul(0.12).add(0.5), 0.2, 1);
    const caustic = causticNet(S, world.x, world.z, t).mul(depthShare).mul(exp(dist.mul(-0.01)))
      .mul(bag.pulse.mul(1.5).add(0.55)).toVar();
    // a second sheet of light drifting the other way, in the jellyfish's colour: the seabed is never lit one way
    const c = sin(world.x.mul(0.9).sub(t.mul(0.5)).add(sin(world.z.mul(0.8).add(t.mul(0.4))).mul(1.3)));
    const d = sin(world.z.mul(1.1).add(t.mul(0.45)).add(sin(world.x.mul(0.7).sub(t.mul(0.35))).mul(1.2)));
    const drift = pow(max(c.mul(d), 0), 3).mul(clampNode(world.y.negate().mul(0.1).add(0.4), 0.15, 1))
      .mul(exp(dist.mul(-0.018)));
    const tint = mix(vec3(1, 1, 1), bag.light.node.mul(1.4), 0.3);
    // the net lights the ground it falls on: half its own colour, half the ground's
    const net = light(S).mul(0.4).add(rgb.mul(1.1)).mul(caustic);
    // the abyss has no light from above: its seabed glows by itself, in wide pools of two colours that swell with the bass
    const own = vec3(0).toVar();
    If(bag.amount.abyss.greaterThan(0), () => {
      const e = sin(world.x.mul(0.21).add(t.mul(0.3)).add(sin(world.z.mul(0.17).sub(t.mul(0.2))).mul(1.6)));
      const f = sin(world.z.mul(0.26).sub(t.mul(0.24)).add(sin(world.x.mul(0.13).add(t.mul(0.17))).mul(1.4)));
      const pools = pow(max(e.mul(f).mul(0.5).add(0.5), 0), 3).mul(exp(dist.mul(-0.012))).mul(bag.amount.abyss).mul(u.bass.mul(1.6).add(0.7));
      own.assign(mix(bag.glow.node, bag.light.node, smoothstep(-0.4, 0.4, e)).mul(rgb.mul(1.6).add(0.16)).mul(caustic.mul(0.9).add(0.6)).mul(pools));
    });
    const lit = rgb.mul(tint).mul(grade.lit).add(net).add(bag.glow.node.mul(drift).mul(0.3)).add(own.mul(2));
    return vec4(mix(farWater(S, world, dist), lit, absorb.mul(float(1).sub(smoothstep(FADE.from, FADE.to, dist)))), 1);
  })();
}

/** The same for a colour that is dear to work out: `own({ world, dist })` gives it (rgb), and is asked for only where the water lets
 * any of it through. */
export function waterOver(S, u, own) {
  return S.Fn(() => {
    const world = S.positionWorld;
    const dist = S.length(world.sub(S.cameraPosition)).toVar();
    const out = S.vec4(farWater(S, world, dist), 1).toVar();
    S.If(dist.lessThan(FADE.to), () => { out.assign(waterColour(S, u, S.vec4(own({ world, dist }), 1))); });
    return out;
  })();
}

/** The far surface seen from below as a material for a big plane hung over the camera: a soft bright window straight up,
 * dark mirror-water toward the horizon, fine glints of light across it, all fading into the deep colour with distance
 * (the fog's own reach). */
export function surfaceMaterial(T, S, u, cover = null) {
  const {
    vec3, vec4, float, mix, sin, pow, max, abs, length, smoothstep, positionWorld, cameraPosition, normalize,
  } = S;
  const material = new T.MeshBasicNodeMaterial();
  material.side = T.DoubleSide;
  const world = positionWorld;
  const toSurface = world.sub(cameraPosition);
  const dist = length(toSurface);
  const up = abs(normalize(toSurface).y);
  const t = u.time;
  const wave = sin(world.x.mul(1.1).add(t.mul(0.9)).add(sin(world.z.mul(0.62).sub(t.mul(0.4))).mul(1.6)))
    .mul(sin(world.z.mul(1.0).sub(t.mul(0.75)).add(sin(world.x.mul(0.54).add(t.mul(0.5))).mul(1.4))));
  const fine = sin(world.x.mul(2.3).sub(t.mul(1.4)).add(wave.mul(2))).mul(sin(world.z.mul(2.1).add(t.mul(1.1)).sub(wave.mul(2))));
  const sparkle = pow(max(wave.mul(0.7).add(fine.mul(0.5)), 0), 3);
  const window = smoothstep(0.5, 0.82, up);
  const glow = mix(farWater(S, world, dist).mul(1.4), light(S, u).mul(0.8), window);
  // the surface's own shimmer reads out to the horizon (the water is not brightened: only the surface is)
  const water = glow.mul(sparkle.mul(0.6).add(0.85)).add(light(S, u).mul(sparkle).mul(window.mul(0.5).add(0.5)).mul(0.7));
  const dim = float(1).sub(waterBag(S).amount.abyss.mul(ABYSS_DIM));
  const ripple = (cover ? cover(water, world, dist) : water).mul(dim);
  // it ends in the background's own colour, so its far edge never shows
  const end = mix(farWater(S, world, dist), deep(S), smoothstep(SURFACE_FADE.from, SURFACE_FADE.to, dist));
  material.colorNode = vec4(mix(ripple, end, smoothstep(SURFACE_FADE.from * 0.6, SURFACE_FADE.to * 0.85, dist)), 1);
  return material;
}

/** The bubbles' place: a box around the camera that wraps as the camera moves, each bubble rising at its own pace
 * and swaying; a function of the instance and the clock, no buffer. */
export function bubblePosition(S, u) {
  const {
    vec3, vec4, float, fract, sin, mod, cameraPosition, instanceIndex,
  } = S;
  const i = float(instanceIndex);
  const h = (k) => fract(sin(i.mul(12.9898).add(k * 78.233)).mul(43758.5453));
  const box = vec3(36, 26, 44);
  const speed = h(3).mul(1.1).add(0.8);
  const raw = vec3(
    h(1).mul(box.x).add(sin(u.time.mul(h(5).mul(0.8).add(0.4)).add(h(6).mul(6.28))).mul(0.6)),
    h(2).mul(box.y).add(u.time.mul(speed)),
    h(4).mul(box.z),
  );
  const off = mod(raw.sub(cameraPosition), box).sub(box.mul(0.5)).sub(vec3(0, 0, 9));
  return { node: vec4(cameraPosition.add(off), 1), size: h(7) };
}

/** The jellyfish: `JELLY.count` of them, each a bell and `JELLY.parts - 1` tentacle dots, one sprite each. */
export const JELLY = Object.freeze({ count: 14, parts: 5 });
export const FLECKS = 150;

/** The jellyfish's places (a function of the instance and the clock, no buffer): each drifts through a box around the
 * camera that wraps as the camera moves, never above the surface. Returns the place node, the part (0 the bell) and the
 * pulse (-1 to 1) for the shader's size and colour. */
export function jellyPosition(S, u) {
  const {
    vec3, vec4, float, fract, floor, sin, mod, min, cameraPosition, instanceIndex,
  } = S;
  const i = float(instanceIndex);
  const jelly = floor(i.div(JELLY.parts));
  const part = i.sub(jelly.mul(JELLY.parts));
  const h = (k) => fract(sin(jelly.mul(12.9898).add(k * 78.233)).mul(43758.5453));
  const box = vec3(90, 16, 110);
  const t = u.time;
  const raw = vec3(
    h(1).mul(box.x).add(t.mul(h(2).sub(0.5).mul(0.8))),
    h(3).mul(box.y).add(sin(t.mul(0.2).add(h(4).mul(6.28))).mul(3)),
    h(5).mul(box.z).add(t.mul(h(6).sub(0.5).mul(0.6))),
  );
  const off = mod(raw.sub(cameraPosition), box).sub(box.mul(0.5)).sub(vec3(0, 0, 16));
  const pulse = sin(t.mul(h(7).mul(0.6).add(0.9)).add(h(8).mul(6.28)));
  const drop = part.mul(1.1).mul(float(1).sub(pulse.mul(0.15)));
  const sway = sin(t.mul(0.8).sub(part.mul(0.7)).add(h(9).mul(6.28))).mul(part).mul(0.35);
  const at = cameraPosition.add(off).add(vec3(sway, drop.negate(), sway.mul(0.6)));
  const placed = vec3(at.x, min(at.y, cameraPosition.y.add(SURFACE_RISE - 1)), at.z);
  return { node: vec4(placed, 1), part, pulse, scale: h(10) };
}

/** The bioluminescent flecks' places: still points in a box around the camera, drifting a little; each has a
 * threshold `gate` (0 to 1) the beat's flash must pass for the fleck to light. */
export function fleckPosition(S, u) {
  const {
    vec3, vec4, float, fract, sin, mod, cameraPosition, instanceIndex,
  } = S;
  const i = float(instanceIndex);
  const h = (k) => fract(sin(i.mul(17.131).add(k * 91.7)).mul(43758.5453));
  const box = vec3(60, 18, 70);
  const raw = vec3(
    h(1).mul(box.x).add(sin(u.time.mul(0.3).add(h(5).mul(6.28))).mul(0.8)),
    h(2).mul(box.y).add(u.time.mul(0.15)),
    h(3).mul(box.z),
  );
  const off = mod(raw.sub(cameraPosition), box).sub(box.mul(0.5)).sub(vec3(0, 0, 12));
  return { node: vec4(cameraPosition.add(off), 1), gate: h(4), phase: h(6) };
}

/** The kelp segments' place: a strand's root from `buffer` (per segment: x, y, z, segment + phase), the strand's height
 * from its phase, a sway that grows with the height. `buffer.element(instanceIndex)` is read, so it works on
 * both tiers. Returns the node, the segment's height share and the phase for the shader's colour and size. */
export function kelpPosition(S, u, buffer) {
  const {
    vec3, vec4, float, floor, fract, sin, cos, instanceIndex,
  } = S;
  const e = buffer.element(instanceIndex);
  const seg = floor(e.w);
  const phase = fract(e.w);
  const s = seg.add(0.5).div(KELP.segs);
  const height = phase.mul(KELP.heightRange).add(KELP.minHeight);
  const t = u.time.mul(float(0.7).add(phase.mul(0.5)));
  const sway = s.mul(s).mul(1.7);
  const place = vec3(
    e.x.add(sin(t.add(s.mul(2.6)).add(phase.mul(20))).mul(sway)),
    e.y.add(s.mul(height)),
    e.z.add(cos(t.mul(0.8).add(s.mul(2.2)).add(phase.mul(11))).mul(sway.mul(0.7))),
  );
  return { node: vec4(place, 1), s, phase };
}

/** How much of the haze's colouring stays under a full-frame hit: 1 at rest, 0 when `full` is 1. */
export function hazeKeep(S, full) {
  return S.float(1).sub(full);
}

/** The water's edge at the depth `depth` (`waterlineOf`): `above` 1 in the air, `seam` the bright line along it. */
export const edgeOf = (S, depth) => ({ above: sstOf(S)(0.003, -0.003, depth), seam: S.pow(S.max(S.float(1).sub(S.abs(depth).mul(60)), 0), 2) });

/** How far under the plain waterline `uv` is (under 0: in the air): a wavy line a little above the middle. */
export function plainDepth(S, uv, t, beat) {
  const swell = beat.mul(0.8).add(1);
  const line = S.float(0.42).add(S.sin(uv.x.mul(21).add(t.mul(1.3))).mul(0.011).mul(swell)).add(S.sin(uv.x.mul(53).sub(t.mul(2.2))).mul(0.005).mul(swell));
  return uv.y.sub(line);
}

/** How far outside the drop's reach `uv` is: over 0 the drop changes nothing there and `plainDepth` is the whole waterline. */
export function dropFar(S, uv, aspect) {
  const { x, y, r } = waterBag(S).piece;
  return S.length(S.vec2(uv.x.sub(x).mul(aspect), uv.y.sub(y))).sub(r.mul(1.1).add(0.16));
}

/** The waterline of the split view at `uv` (the level picture, y down): a wavy line a little above the middle; where the centre piece stands the sea
 * rises to it and holds it in a drop, so that the piece is never cut. `depth` how far under the water's edge it is (under 0: in the air), `bend` the way
 * the picture is drawn together in the drop, `wet` how much light lies on it. `beat` 0 to 1 makes the water quiver. */
export function waterlineOf(S, uv, t, aspect, beat, deepAt = plainDepth(S, uv, t, beat)) {
  const { vec2, float, sin, pow, max, abs, length, atan } = S;
  const sst = sstOf(S);
  const { x, y, r } = waterBag(S).piece;
  const pulse = waterBag(S).pulse;
  // the drop: a ball round the piece whose skin runs in waves, more with a kick
  const from = vec2(uv.x.sub(x).mul(aspect), uv.y.sub(y));
  const off = length(from).add(1e-4);
  const round = atan(from.y, from.x);
  const skin = sin(round.mul(3).add(t.mul(1.7))).mul(0.035).add(sin(round.mul(5).sub(t.mul(2.6))).mul(pulse.mul(0.045).add(0.018))).add(1);
  const radius = max(r.mul(skin), 1e-3);
  const inDrop = radius.sub(off);
  // where the two meet the water is drawn up between them
  const neck = sst(0.02, 0.1, r).mul(0.13).add(0.001);
  const near = max(neck.sub(abs(deepAt.sub(inDrop))), 0).div(neck);
  const depth = max(deepAt, inDrop).add(near.mul(near).mul(neck).mul(0.25));
  // only the part that stands over the sea is a lens, and only round the piece
  const over = sst(-0.12, 0, inDrop).mul(sst(0.03, -0.05, deepAt)).mul(float(1).sub(edgeOf(S, depth).above)).mul(sst(0.02, 0.1, r));
  const rim = pow(sst(0.75, 0, inDrop.div(radius)), 3).mul(over);
  const way = from.div(off);
  const gleam = pow(max(way.x.mul(0.64).sub(way.y.mul(0.77)), 0), 14).mul(sst(0.62, 0.8, off.div(radius))).mul(sst(0.97, 0.88, off.div(radius)));
  const low = pow(max(way.y.mul(0.8).sub(way.x.mul(0.6)), 0), 5).mul(sst(0.55, 0.95, off.div(radius)));
  return {
    depth, bend: vec2(way.x.div(aspect), way.y).mul(rim).mul(radius).mul(-0.55), wet: gleam.mul(0.9).add(low.mul(0.22)).add(rim.mul(0.1)).mul(over),
  };
}

/** The air over the split view's waterline: the palette's two colours, banks of cloud that lie toward the horizon and drift, a low sun behind them that
 * lights their edges. It is worked out only where it is seen (`seen` over 0). */
function skyOver(S, u) {
  const { vec2, vec3, float, mix, pow, max, sin, length, Fn, If } = S;
  const sst = sstOf(S);
  return (uv, seen) => Fn(() => { // (the banks lie over the level horizon and not over each wave)
    const out = vec3(0).toVar();
    If(seen.greaterThan(0.002), () => {
      const up = sst(0.42, 0, uv.y).toVar();
      const to = length(vec2(uv.x.sub(0.62).mul(1.7), uv.y.sub(0.32))).toVar();
      const far = float(0.42).sub(uv.y).max(0).add(0.07).toVar();
      // the banks lie on a level over the sea: long and close at the horizon, wide and torn overhead
      const p = vec2(uv.x.sub(0.5).div(far).mul(0.34).add(u.time.mul(0.012)), float(0.3).div(far)).toVar();
      const torn = sin(p.x.mul(1.3).add(p.y.mul(0.7))).mul(0.6).add(sin(p.x.mul(2.9).sub(p.y.mul(1.9)).add(1.7)).mul(0.35)).toVar();
      const wide = sin(p.y.mul(2.3).add(torn.mul(2)).add(p.x.mul(0.6))).toVar();
      const small = sin(p.y.mul(5.7).sub(torn.mul(3.1)).add(p.x.mul(2.1)));
      const wisps = sin(p.x.mul(6.3).add(p.y.mul(9.1)).add(wide.mul(2.3)));
      const thick = wide.mul(0.3).add(small.mul(0.17)).add(wisps.mul(0.08)).add(0.45).toVar();
      const bank = sst(0.5, 0.78, thick).mul(sst(0.02, 0.3, up)).toVar();
      const glow = max(to.mul(-1.15).add(1), 0).toVar();
      glow.mulAssign(glow);
      const sun = pow(max(to.mul(-3.2).add(1), 0), 3);
      const clear = mix(u.colB.mul(1.1), u.colA.mul(0.52), up).mul(glow.mul(0.45).add(0.88));
      const lit = mix(u.colA, vec3(1, 0.93, 0.8), 0.35).mul(glow.mul(1.1).add(0.12));
      const cloud = mix(mix(u.colA, u.colB, 0.4).mul(0.2), lit, sst(0.85, 0.52, thick).mul(glow.mul(0.7).add(0.3)));
      out.assign(mix(clear, cloud, bank.mul(0.85)).add(vec3(1, 0.93, 0.8).mul(sun).mul(bank.mul(-0.45).add(0.85))));
    });
    return out;
  })();
}

/** Write where the centre piece at `at` (`{ x, y, z, size }`, or null) lies on the picture turned back level into the bag's `piece`: `camera` the
 * frame's, `turned` its turn `(cos, sin, aspect)` (tsl/upright.js). Its size comes and goes over some frames: `now` is the one it has, `ease` 0 to 1
 * the way it goes to the one it should have. A picture without time (`ease` 0) keeps the share it had of that one, as the camera may
 * swing on. Gives back the size it has then. Nothing is made. */
export function pieceAt(bag, at, camera, turned, now, ease) {
  let goal = 0;
  if (at && camera && at.size > 0) {
    const e = camera.matrixWorld.elements;
    const p = camera.projectionMatrix.elements;
    const dx = at.x - e[12];
    const dy = at.y - e[13];
    const dz = at.z - e[14];
    const ahead = -(dx * e[8] + dy * e[9] + dz * e[10]);
    if (ahead > at.size * 0.5) {
      const c = turned ? turned.x : 1;
      const s = turned ? turned.y : 0;
      const a = turned ? turned.z : p[5] / p[0];
      const px = ((dx * e[0] + dy * e[1] + dz * e[2]) * p[0] * 0.5 * a) / ahead;
      const py = (-(dx * e[4] + dy * e[5] + dz * e[6]) * p[5] * 0.5) / ahead;
      bag.piece.x.value = (px * c + py * s) / a + 0.5;
      bag.piece.y.value = py * c - px * s + 0.5;
      goal = Math.min(PIECE_MOST, (at.size * PIECE_WIDE * p[5] * 0.5) / ahead);
    }
  }
  const size = ease > 0 ? now + (goal - now) * ease : goal * bag.piece.share;
  if (ease > 0 && goal > 0) bag.piece.share = Math.min(1, size / goal);
  bag.piece.r.value = size;
  return size;
}

/** The world's post hook: the picture rippled by travelling light (the surface's), tinted toward the water, hazed
 * toward the deep colour lower down the screen, with shafts of light from the surface. `screenUV` is y down, so the
 * surface is the top of the screen (y = 0) and `top` is 1 there. `(texture, full)`: the ripple, the tint, the haze and
 * the shafts all scale by `1 - full`, so a full-frame hit shows the plain picture. */
export function createHazeHook(S, u) {
  const {
    vec2, vec3, vec4, float, mix, sin, pow, max, smoothstep, screenUV, Fn, If,
  } = S;
  const split = waterBag(S).amount.split;
  const air = skyOver(S, u);
  return (tex, full) => {
    const keep = hazeKeep(S, full);
    const upright = uprightOf(S, u.turned); // the surface stays overhead when the camera turns over
    const { uv } = upright;
    const t = u.time;
    const top = float(1).sub(uv.y);
    const wob = vec2(
      sin(uv.y.mul(46).add(t.mul(1.7)).add(sin(uv.x.mul(9).add(t.mul(0.6))).mul(2))),
      sin(uv.x.mul(38).sub(t.mul(1.3)).add(sin(uv.y.mul(7).sub(t.mul(0.5))).mul(2))),
    ).mul(keep.mul(0.0035));
    const share = split.mul(keep);
    // (the waterline is worked out while there is one: under it all is water)
    const held = Fn(() => {
      const out = vec4(0, 0, 1, 0).toVar();
      If(share.greaterThan(0.002), () => {
        const aspect = u.turned ? u.turned.z : float(16 / 9);
        const beat = u.bass ?? float(0);
        const plain = plainDepth(S, uv, t, beat).toVar();
        out.z.assign(plain);
        // (and the drop only round the piece)
        If(waterBag(S).piece.r.greaterThan(0.0005).and(dropFar(S, uv, aspect).lessThan(0)), () => {
          const { bend, depth, wet } = waterlineOf(S, uv, t, aspect, beat, plain);
          out.assign(vec4(bend, depth, wet));
        });
      });
      return out;
    })().toVar();
    const edge = edgeOf(S, held.z);
    const clear = edge.above.mul(share).toVar();
    // (what is seen in the drop is drawn together toward its rim, as in a ball of water)
    const seen = tex.sample(screenUV.add(wob).add(upright.way(held.x.mul(share), held.y.mul(share)))).level(0).rgb;
    // the haze: the deep water's from below, the other water's from above and from one side, which drifts across
    const side = smoothstep(0.15, 0.95, uv.x.add(sin(t.mul(0.04)).mul(0.3)).add(top.mul(0.35)));
    const haze = smoothstep(0.1, 1, uv.y).mul(0.06).add(side.mul(0.12)).add(0.03);
    const veil = mix(deep(S), dimmed(S, waterBag(S).mid.node), side).mul(1.4);
    const body = mix(seen.mul(mix(vec3(1), waterBag(S).light.node.mul(1.4), keep.mul(0.18))), veil, haze.mul(keep));
    // the shafts fall from a far shimmering surface: rays that spread from a point well above the top of the view, their
    // brightness drifting along the ray and swelling a little with a kick's pulse; soft at the edges, strongest at the top
    const dy = uv.y.add(0.9);
    const ang = uv.x.sub(float(0.5).add(sin(t.mul(0.05)).mul(0.12))).div(dy);
    const rays = waterBag(S).vary.rays;
    const ray = sin(ang.mul(rays).add(sin(ang.mul(7).add(t.mul(0.21))).mul(1.4)).add(t.mul(0.15)))
      .mul(sin(ang.mul(rays.mul(41 / RAYS.base)).sub(t.mul(0.11)).add(uv.y.mul(1.7))).mul(0.4).add(0.6));
    const shaft = pow(max(ray, 0), 2.2).mul(top.mul(top).mul(0.75).add(0.25)).mul(keep.mul(waterBag(S).pulse.mul(0.12).add(0.13)));
    const glimmer = smoothstep(0.35, 0, uv.y).mul(0.05).mul(keep);
    // in the abyss no light falls from the surface: the shafts go out with the rest of its light
    const lit = float(1).sub(waterBag(S).amount.abyss.mul(ABYSS_DIM));
    // (where all is air nothing of the water is looked up or worked out)
    const under = Fn(() => {
      const out = vec3(0).toVar();
      If(clear.lessThan(0.998), () => { out.assign(body.add(light(S, u).mul(shaft.add(glimmer)).mul(lit))); });
      return out;
    })();
    return vec4(mix(under, air(uv, clear), clear).add(light(S, u).mul(edge.seam.mul(0.75).add(held.w)).mul(share)), 1);
  };
}
