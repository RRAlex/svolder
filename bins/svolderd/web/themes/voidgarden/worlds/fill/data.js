/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The data world's fill (worlds/fill.js): six ground surfaces, four set pieces and three lives.
//
//   surfaces  rain, ledger, static (the glyph land's three streams), ascii (the land shaded in text characters), hexdump (rows of
//             a memory dump), circuits (traces, pads and chips); the world's colour hook blends the pair on show (worlds/data.js)
//   pieces    terminalroom (a hall of screens the flight passes through), termwindow (a floating terminal window), textbridge (a
//             deck of running text over the flight), servertower (a far rack tower of small lights). All four are extras: a
//             phone has the surfaces only
//   life      packets (bright streaks run along lanes beside the flight, the snares send a surge), cursors (block cursors
//             that flash on the beat events) and burst (sets the uniform the pieces' text lights with)
// The geometry of the pieces is plain panels (`panelsOf`): each face has its own normal, which the materials tell the faces by.
// Pure and seeded: a piece's place is the placer's, a life's lanes are hashes of its slot, and its positions follow the camera's
// depth and the scene's seconds (the world's rig time), never a wall clock.

import { registerFill } from '../fill.js';
import { frameLevel } from '../../layers/marks.js';
import {
  ascii, bridgeMaterial, burstOf, circuits, hexdump, roomMaterial, streamsOf, towerMaterial, windowMaterial,
} from '../../tsl/data.js';

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);

/** The quads `[[corner x4 (flat x, y, z each)], [normal]]` of an axis box. */
export function boxQuads(x0, x1, y0, y1, z0, z1, out = []) {
  out.push([[x1, y0, z0, x1, y1, z0, x1, y1, z1, x1, y0, z1], [1, 0, 0]]);
  out.push([[x0, y0, z1, x0, y1, z1, x0, y1, z0, x0, y0, z0], [-1, 0, 0]]);
  out.push([[x0, y1, z0, x0, y1, z1, x1, y1, z1, x1, y1, z0], [0, 1, 0]]);
  out.push([[x0, y0, z1, x0, y0, z0, x1, y0, z0, x1, y0, z1], [0, -1, 0]]);
  out.push([[x1, y0, z1, x1, y1, z1, x0, y1, z1, x0, y0, z1], [0, 0, 1]]);
  out.push([[x0, y0, z0, x0, y1, z0, x1, y1, z0, x1, y0, z0], [0, 0, -1]]);
  return out;
}

/** Flat buffers of the quads: `{ position, normal, index }` (four vertices and two triangles a quad, one normal each). */
export function panelsOf(quads) {
  const position = new Float32Array(quads.length * 12);
  const normal = new Float32Array(quads.length * 12);
  const index = new Uint16Array(quads.length * 6);
  quads.forEach(([corners, n], q) => {
    position.set(corners, q * 12);
    for (let v = 0; v < 4; v++) normal.set(n, q * 12 + v * 3);
    index.set([0, 1, 2, 0, 2, 3].map((i) => i + q * 4), q * 6);
  });
  return { position, normal, index };
}

/** The geometry of a quad list. */
const geometryOf = (T, quads) => {
  const { position, normal, index } = panelsOf(quads);
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(position, 3));
  g.setAttribute('normal', new T.BufferAttribute(normal, 3));
  g.setIndex(new T.BufferAttribute(index, 1));
  return g;
};

/** The hall: unit coordinates, 2 wide (x -1 to 1), 1.2 tall, 2.4 long (z -1.2 to 1.2), open at both ends; floor, two walls and a ceiling. */
export const ROOM = Object.freeze({ half: 1, height: 1.2, length: 1.2 });
export const roomQuads = () => [
  [[-1, 0, -1.2, -1, 1.2, -1.2, -1, 1.2, 1.2, -1, 0, 1.2], [1, 0, 0]],
  [[1, 0, 1.2, 1, 1.2, 1.2, 1, 1.2, -1.2, 1, 0, -1.2], [-1, 0, 0]],
  [[-1, 1.2, -1.2, -1, 1.2, 1.2, 1, 1.2, 1.2, 1, 1.2, -1.2], [0, -1, 0]],
  [[-1, 0.02, 1.2, -1, 0.02, -1.2, 1, 0.02, -1.2, 1, 0.02, 1.2], [0, 1, 0]],
];
/** The window: a plane 2 wide and 1.24 tall facing the flight. */
export const windowQuads = () => [[[-1, -0.62, 0, 1, -0.62, 0, 1, 0.62, 0, -1, 0.62, 0], [0, 0, 1]]];
/** The bridge: a deck across (x -1.1 to 1.1, y 1.2 to 1.28, z -0.25 to 0.25) on two pillars. */
export const bridgeQuads = () => [
  ...boxQuads(-1.1, 1.1, 1.2, 1.28, -0.25, 0.25),
  ...boxQuads(-1.04, -0.94, -0.05, 1.2, -0.06, 0.06),
  ...boxQuads(0.94, 1.04, -0.05, 1.2, -0.06, 0.06),
];
/** The tower: a block (y -1 to 6, sunk a unit under the ground) with an aerial. */
export const towerQuads = () => [
  ...boxQuads(-0.5, 0.5, -2.5, 6, -0.5, 0.5),
  ...boxQuads(-0.03, 0.03, 6, 7.2, -0.03, 0.03),
];

const pieces = {
  terminalroom: {
    geometry: (T) => geometryOf(T, roomQuads()),
    material: roomMaterial,
    weight: 1,
    radius: 1,
    size: [14, 21],
    place: 'around',
    spin: false,
    anchor: 'floor',
    extras: true,
  },
  termwindow: {
    geometry: (T) => geometryOf(T, windowQuads()),
    material: windowMaterial,
    weight: 1.8,
    radius: 1.2,
    size: [9, 15],
    reach: [0, 22],
    arc: [Math.PI * 0.1, Math.PI * 0.9],
    spin: false,
    extras: true,
  },
  textbridge: {
    geometry: (T) => geometryOf(T, bridgeQuads()),
    material: bridgeMaterial,
    weight: 1,
    radius: 1.1,
    size: [14, 20],
    place: 'around',
    spin: false,
    anchor: 'floor',
    extras: true,
  },
  servertower: {
    geometry: (T) => geometryOf(T, towerQuads()),
    material: towerMaterial,
    weight: 1.2,
    radius: 0.6,
    size: [5, 8],
    reach: [24, 110],
    arc: [-Math.PI * 0.03, Math.PI * 0.03],
    mirror: true,
    anchor: 'floor',
    extras: true,
  },
};

// ------------------------------------------------------------------------------------------------------ life

/** The least of the beat's pulse that is still alight. */
const SEEN = 0.02;
/** Hashes of a slot and a salt, 0 to 1 (an integer hash; no string, no closure). */
const hashOf = (i, k) => {
  let h = Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(k + 7, 0x85ebca6b);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 13;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};

export const PACKETS = Object.freeze({
  count: 40, range: 300, lane: [8, 46], speed: [10, 30], length: [7, 20], lift: [0.5, 3.6], width: 0.24,
});
export const CURSORS = Object.freeze({
  count: 12, range: 280, lane: [10, 50], lift: [1.2, 5], size: [1.1, 2.2], perBeat: 3,
});

/** The seconds the scene has run between two frames (the rig's time: mute stops it, a pause slows it), 0 at Still. */
const stepOf = (state, frame, level) => {
  const now = frame.u?.time ?? 0;
  const dt = level > 0 && state.last !== null ? Math.min(0.25, Math.max(0, now - state.last)) : 0;
  state.last = now;
  return dt;
};

/** Packets: one instanced mesh of streaks, each running toward the camera along a lane beside the flight line at a speed of
 * its own; the music's density decides how many run, a snare sends a surge that speeds and lengthens them. */
const makePackets = () => {
  const state = {
    mesh: null, last: null, phase: 0, surge: 0, dens: -1,
  };
  return {
    name: 'packets',
    extras: true, // 0.44.0 4.1c hook (draws only with the world effects on: not built without them)
    build(ctx, seed, kit) {
      const { T, S, u, lib } = ctx;
      const {
        vec3, vec4, mix, pow, positionGeometry, smoothstep, length, cameraPosition, positionWorld,
      } = S;
      const material = new T.MeshBasicNodeMaterial();
      material.transparent = true;
      material.depthWrite = false;
      material.blending = T.AdditiveBlending;
      // the head (the +z end, toward the camera) is white-hot, the tail the palette's second colour fading out
      const t = positionGeometry.z.add(0.5);
      const head = pow(t, 3);
      const ink = mix(u.colB, u.colA, head).mul(head.mul(2.2).add(0.1)).add(vec3(1, 1, 1).mul(pow(t, 12)).mul(0.8));
      const far = smoothstep(200, 300, length(positionWorld.sub(cameraPosition))).oneMinus();
      const out = ink.mul(smoothstep(0, 0.08, t)).mul(u.bass.mul(0.8).add(1)).mul(far);
      material.colorNode = vec4(lib ? lib.finish(out, u) : out, 1);
      const geometry = new T.BoxGeometry(PACKETS.width, PACKETS.width, 1);
      state.mesh = new T.InstancedMesh(geometry, material, PACKETS.count);
      state.mesh.count = 0;
      state.mesh.frustumCulled = false;
      state.mesh.name = 'data-packets';
      kit.root.add(state.mesh);
      state.last = null;
      state.phase = 0;
      state.surge = 0;
      state.dens = -1;
    },
    update(ctx, frame) {
      const mesh = state.mesh;
      const cam = frame.cam;
      if (!mesh || !cam) return;
      const level = frameLevel(frame);
      const dt = stepOf(state, frame, level);
      const shown = frame.wfx !== false && frame.budget?.wfx !== false;
      if (!shown) {
        mesh.count = 0;
        return;
      }
      if (frame.events && level > 0) {
        for (let i = 0; i < frame.events.length; i++) if (frame.events[i].type === 'snare') state.surge = 1;
      }
      state.surge *= Math.exp(-dt * 2.2);
      state.phase += dt * (1 + 2.2 * state.surge);
      const want = clamp(0.2 + 0.5 * clamp(frame.director?.groove?.energy ?? 0) + 0.55 * clamp(frame.u?.loud ?? 0));
      state.dens = state.dens < 0 ? want : state.dens + (want - state.dens) * (1 - Math.exp(-dt / 2));
      const n = Math.ceil(PACKETS.count * state.dens);
      const seam = ctx.terrain;
      const m = mesh.instanceMatrix.array;
      const range = PACKETS.range;
      for (let i = 0; i < n; i++) {
        const speed = PACKETS.speed[0] + (PACKETS.speed[1] - PACKETS.speed[0]) * hashOf(i, 1);
        const ahead = (((hashOf(i, 2) * range - state.phase * speed) % range) + range) % range;
        const z = cam.z - 6 - ahead;
        const side = hashOf(i, 3) < 0.5 ? -1 : 1;
        const x = (seam?.flightX ? seam.flightX(z) : 0) + side * (PACKETS.lane[0] + (PACKETS.lane[1] - PACKETS.lane[0]) * hashOf(i, 4));
        const ground = seam?.height ? Math.max(0, seam.height(x, z)) : 0;
        const y = ground + PACKETS.lift[0] + (PACKETS.lift[1] - PACKETS.lift[0]) * hashOf(i, 5);
        const len = (PACKETS.length[0] + (PACKETS.length[1] - PACKETS.length[0]) * hashOf(i, 6)) * (1 + 0.8 * state.surge);
        const o = i * 16;
        m[o] = 1; m[o + 1] = 0; m[o + 2] = 0; m[o + 3] = 0;
        m[o + 4] = 0; m[o + 5] = 1; m[o + 6] = 0; m[o + 7] = 0;
        m[o + 8] = 0; m[o + 9] = 0; m[o + 10] = len; m[o + 11] = 0;
        m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1;
      }
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      state.mesh = null;
    },
  };
};

/** Cursors: block cursors standing on the land beside the flight (the camera's depth places them, as the glass columns are),
 * each flashing when a beat event picks it; Still and a pause hold them half lit. */
const makeCursors = () => {
  const state = {
    mesh: null, last: null, lit: new Float32Array(CURSORS.count), beat: 0,
  };
  return {
    name: 'cursors',
    extras: true, // 0.44.0 4.1c hook (draws only with the world effects on: not built without them)
    build(ctx, seed, kit) {
      const { T, S, u, lib } = ctx;
      const {
        vec4, smoothstep, length, cameraPosition, positionWorld,
      } = S;
      const material = new T.MeshBasicNodeMaterial();
      material.transparent = true;
      material.depthWrite = false;
      material.blending = T.AdditiveBlending;
      const far = smoothstep(200, 300, length(positionWorld.sub(cameraPosition))).oneMinus();
      const out = u.colA.mul(1.8).add(u.colB.mul(0.2)).mul(far);
      material.colorNode = vec4(lib ? lib.finish(out, u) : out, 1);
      const geometry = new T.BoxGeometry(0.55, 1, 0.12);
      state.mesh = new T.InstancedMesh(geometry, material, CURSORS.count);
      state.mesh.count = 0;
      state.mesh.frustumCulled = false;
      state.mesh.name = 'data-cursors';
      kit.root.add(state.mesh);
      state.last = null;
      state.lit.fill(0);
      state.beat = 0;
    },
    update(ctx, frame) {
      const mesh = state.mesh;
      const cam = frame.cam;
      if (!mesh || !cam) return;
      const level = frameLevel(frame);
      const dt = stepOf(state, frame, level);
      const shown = frame.wfx !== false && frame.budget?.wfx !== false;
      const still = level === 0 || Boolean(frame.cues?.mute) || Boolean(frame.cues?.pause);
      const lit = state.lit;
      for (let i = 0; i < CURSORS.count; i++) lit[i] *= Math.exp(-dt * 5);
      if (!still && frame.events) {
        for (let j = 0; j < frame.events.length; j++) {
          if (frame.events[j].type !== 'beat') continue;
          state.beat++;
          for (let k = 0; k < CURSORS.perBeat; k++) lit[(state.beat * CURSORS.perBeat + k) % CURSORS.count] = 1;
        }
      }
      if (!shown) {
        mesh.count = 0;
        return;
      }
      const seam = ctx.terrain;
      const m = mesh.instanceMatrix.array;
      const range = CURSORS.range;
      for (let i = 0; i < CURSORS.count; i++) {
        const base = hashOf(i, 11) * range;
        const lap = Math.floor((cam.z - base) / range);
        const z = base + range * lap;
        const side = (((lap % 2) + 2) % 2 < 1 ? 1 : -1) * (hashOf(i, 12) < 0.5 ? 1 : -1);
        const x = (seam?.flightX ? seam.flightX(z) : 0) + side * (CURSORS.lane[0] + (CURSORS.lane[1] - CURSORS.lane[0]) * hashOf(i, 13));
        const ground = seam?.height ? Math.max(0, seam.height(x, z)) : 0;
        const size = CURSORS.size[0] + (CURSORS.size[1] - CURSORS.size[0]) * hashOf(i, 14);
        const glow = still ? 0.5 : lit[i];
        const k = glow > SEEN ? size * (0.55 + 0.45 * glow) : 0;
        const o = i * 16;
        m[o] = k; m[o + 1] = 0; m[o + 2] = 0; m[o + 3] = 0;
        m[o + 4] = 0; m[o + 5] = k * 1.8; m[o + 6] = 0; m[o + 7] = 0;
        m[o + 8] = 0; m[o + 9] = 0; m[o + 10] = k; m[o + 11] = 0;
        m[o + 12] = x; m[o + 13] = ground + CURSORS.lift[0] + (CURSORS.lift[1] - CURSORS.lift[0]) * hashOf(i, 15) + k * 0.9; m[o + 14] = z; m[o + 15] = 1;
      }
      mesh.count = CURSORS.count;
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      state.mesh = null;
    },
  };
};

/** The beat's pulse the pieces' text lights with: a beat event sets it, it falls away, Still and a pause hold it off. */
const makeBurst = () => {
  const state = { last: null, burst: 0, uniform: null };
  return {
    name: 'burst',
    build(ctx) {
      state.uniform = ctx.S ? burstOf(ctx) : null;
      state.last = null;
      state.burst = 0;
    },
    update(ctx, frame) {
      const level = frameLevel(frame);
      const dt = stepOf(state, frame, level);
      const still = level === 0 || Boolean(frame.cues?.mute) || Boolean(frame.cues?.pause);
      state.burst *= Math.exp(-dt * 4);
      if (!still && frame.events) {
        for (let i = 0; i < frame.events.length; i++) if (frame.events[i].type === 'beat') state.burst = 1;
      }
      if (state.uniform) state.uniform.value = still ? 0 : state.burst;
    },
    dispose() {
      state.uniform = null;
    },
  };
};

export const LIFE_NAMES = Object.freeze(['packets', 'cursors', 'burst']);

export default registerFill('data', {
  surfaces: {
    rain: streamsOf(0),
    ledger: streamsOf(1),
    static: streamsOf(2),
    ascii,
    hexdump,
    circuits,
  },
  pieces,
  life: [makePackets, makeCursors, makeBurst],
});
