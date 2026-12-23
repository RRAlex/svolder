/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The sky's fill: the cloud sea's four surfaces, six set pieces and the lightning that lives in the clouds.
//
//   surfaces  cloudsea (the plain sea), cloudcanyon (the sea split into walls), nightsea, lowsun (grazing light); the
//             world's own sea shader draws them (tsl/sky.js; the pair on show is the kit's uniforms)
//   pieces    skyisle (a floating rock island), cloudpillar (a column of cloud, right of the flight) and cloudanvil (a
//             tower with a flat top, left of it), farstorm (a dark far storm with a vein of lightning), skyhalo (two
//             luminous rings, effects only), sunrays (shafts of light through the cloud, effects only)
//   life      the lightning: a flash that follows snares and peaks (a roll each), plus seeded pulses over a loud passage;
//             it lights the storms from within and lifts the sea a little. Motion Still holds it at rest
//
// The balloons, flocks and kites are the objects layer's, which the sky never hides (it prefers them: objects-plan.js
// `WORLD_PREFERS.sky`); no change there. The sky pieces draw with the sea, in the backdrop's layer, so the sea hides
// their feet and they cost the backdrop's share of the resolution.
//
//   islandGeometry(T), blobsGeometry(T, blobs, veined)   the pieces' geometry (authored facing +z, a shaft standing on y = 0)
//   pulseAt(seed, t)          the seeded pulse of the lightning at time `t` (0 to 1): pure
//   flashStep(state, dt, snare, level, loud, seed, t)   one step of the flash (`state.flash`), written in place

import { registerFill } from '../fill.js';
import {
  cloudMass, cloudcanyon, cloudsea, flashOf, haloMaterial, lowsun, nightsea, raysMaterial, rockMaterial,
} from '../../tsl/sky.js';
import { hashStr } from '../../rng.js';
import { frameLevel } from '../../layers/marks.js';

const BACK_LAYER = 1; // the backdrop's camera layer (tsl/post.js `BACK_LAYER`, which imports the worlds)

/** A hash of three numbers, 0 to 1: the geometry's jitter (a function of place, so a seam of duplicated vertices agrees). */
const h3 = (x, y, z) => {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
};

/** A floating rock island: a low plateau on a hanging cone, flat-shaded, jittered by place. Radius 1, top at y 0.22. */
export function islandGeometry(T) {
  const g = new T.IcosahedronGeometry(1, 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const j = 1 + 0.22 * (h3(x, y, z) - 0.5) * 2;
    const k = y > 0 ? 1 : Math.max(0.12, 1 + 0.9 * y);
    p.setXYZ(i, x * k * j, y > 0 ? y * 0.22 : y * 1.25 * j, z * k * j);
  }
  g.computeVertexNormals();
  return g;
}

/** Spheres merged into one geometry, each `[x, y, z, rx, ry, rz]`: the normal is the sphere's own (so a body is smooth), the
 * surface bulges by a function of its direction. With `veined` a zigzag strip stands in front of the front face, its
 * `vein` attribute 1 (the lightning's bolt: the material shows it only while it flashes); the others have it 0. */
export function blobsGeometry(T, blobs, veined = false) {
  const unit = new T.SphereGeometry(1, 14, 10);
  const up = unit.attributes.position;
  const un = unit.attributes.normal;
  const ix = unit.index.array;
  const count = blobs.length * up.count + (veined ? 24 : 0);
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const vein = new Float32Array(count);
  const index = [];
  let o = 0;
  for (const [cx, cy, cz, rx, ry, rz] of blobs) {
    for (let i = 0; i < up.count; i++) {
      const dx = un.getX(i);
      const dy = un.getY(i);
      const dz = un.getZ(i);
      const bulge = 1 + 0.12 * Math.sin(dx * 6.1 + dy * 4.3 + cx) * Math.cos(dz * 5.2 + dy * 3.7 + cz);
      pos[(o + i) * 3] = cx + dx * rx * bulge;
      pos[(o + i) * 3 + 1] = cy + dy * ry * bulge;
      pos[(o + i) * 3 + 2] = cz + dz * rz * bulge;
      nor[(o + i) * 3] = dx;
      nor[(o + i) * 3 + 1] = dy;
      nor[(o + i) * 3 + 2] = dz;
    }
    for (let i = 0; i < ix.length; i++) index.push(o + ix[i]);
    o += up.count;
  }
  unit.dispose();
  if (veined) {
    // a zigzag of six segments down the front face, each a quad (two triangles), in front of the biggest blob
    let top = 0;
    let bottom = 1e9;
    let front = 0;
    for (const [, cy, cz, , ry, rz] of blobs) {
      top = Math.max(top, cy + ry);
      bottom = Math.min(bottom, cy - ry);
      front = Math.max(front, cz + rz);
    }
    let x = 0;
    for (let s = 0; s < 6; s++) {
      const y0 = top - ((top - bottom) * s) / 6;
      const y1 = top - ((top - bottom) * (s + 1)) / 6;
      const x1 = x + (s % 2 ? -1 : 1) * (0.1 + 0.07 * ((s * 5) % 3)) * (top - bottom) * 0.3;
      const base = o;
      const wv = 0.012 * (top - bottom);
      const quad = [[x - wv, y0], [x + wv, y0], [x1 + wv, y1], [x1 - wv, y1]];
      for (let q = 0; q < 4; q++) {
        pos[(o + q) * 3] = quad[q][0];
        pos[(o + q) * 3 + 1] = quad[q][1];
        pos[(o + q) * 3 + 2] = front + 0.02;
        nor[(o + q) * 3 + 2] = 1;
        vein[o + q] = 1;
      }
      index.push(base, base + 1, base + 2, base, base + 2, base + 3);
      o += 4;
      x = x1;
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(pos.subarray(0, o * 3), 3));
  g.setAttribute('normal', new T.BufferAttribute(nor.subarray(0, o * 3), 3));
  g.setAttribute('vein', new T.BufferAttribute(vein.subarray(0, o), 1));
  g.setIndex(index);
  return g;
}

/** A column of billowing cloud: a stack of bulges widening to a crown, root at y 0 (the sea hides its foot). */
const PILLAR = [
  [0, 0.4, 0, 0.85, 0.7, 0.85], [0.05, 1.1, 0, 0.7, 0.6, 0.7], [-0.08, 1.7, 0.02, 0.8, 0.6, 0.8],
  [0.04, 2.3, 0, 0.62, 0.55, 0.62], [0, 2.8, 0, 0.78, 0.55, 0.78], [0.12, 3.25, 0.05, 0.55, 0.45, 0.55],
];
/** A tower with a flat anvil: a narrow stem and a wide spread top. */
const ANVIL = [
  [0, 0.4, 0, 0.55, 0.8, 0.55], [0.03, 1.2, 0, 0.5, 0.7, 0.5], [0, 2, 0, 0.45, 0.6, 0.45],
  [0, 2.65, 0, 1.15, 0.3, 1.15], [0.7, 2.6, 0.2, 0.7, 0.24, 0.7], [-0.7, 2.58, -0.15, 0.75, 0.24, 0.75],
];
/** A far storm: a wide dark mass of overlapping bulges under a spread top, with a vein of lightning in front. */
const STORM = [
  [0, 0.7, 0, 1.4, 0.7, 0.9], [-1.2, 0.6, 0.1, 1, 0.6, 0.8], [1.25, 0.65, 0, 1.05, 0.65, 0.8],
  [0, 1.5, 0, 1.2, 0.7, 0.85], [-0.6, 1.95, 0, 1, 0.55, 0.75], [0.7, 2, 0, 1.1, 0.55, 0.75], [0.05, 2.45, 0, 1.6, 0.28, 1],
];

/** The shaft of light: two crossed trapezoids, standing on y 0 and leaning 0.3 of their height. uv.y is the height. */
function raysGeometry(T) {
  const pos = new Float32Array(2 * 4 * 3);
  const uv = new Float32Array(2 * 4 * 2);
  const index = [];
  for (let q = 0; q < 2; q++) {
    const c = q ? 0 : 1;
    const s = q ? 1 : 0;
    // bottom edge half-width 0.04, top edge 0.1, the top leaning along +x of the quad's own plane
    const corners = [[-0.04, 0, 0], [0.04, 0, 0], [0.3 + 0.1, 1, 0], [0.3 - 0.1, 1, 0]];
    for (let i = 0; i < 4; i++) {
      pos[(q * 4 + i) * 3] = corners[i][0] * c;
      pos[(q * 4 + i) * 3 + 1] = corners[i][1];
      pos[(q * 4 + i) * 3 + 2] = corners[i][0] * s;
      uv[(q * 4 + i) * 2] = i === 1 || i === 2 ? 1 : 0;
      uv[(q * 4 + i) * 2 + 1] = corners[i][1];
    }
    index.push(q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3);
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(pos, 3));
  g.setAttribute('uv', new T.BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}

// the pieces: the arcs keep a piece to one side (0 right, pi up, pi left) at the height its anchor gives
const RIGHT = [-0.05, 0.05];
const LEFT = [Math.PI - 0.05, Math.PI + 0.05];

const skyisle = {
  geometry: islandGeometry,
  material: rockMaterial,
  weight: 1.2, radius: 1.1, size: [7, 15], reach: [4, 60], arc: [0.12, Math.PI - 0.12], anchor: 'floor',
};
const cloudpillar = {
  geometry: (T) => blobsGeometry(T, PILLAR),
  material: (ctx) => cloudMass(ctx, { glow: 0.45 }),
  weight: 1, radius: 0.9, size: [9, 17], reach: [6, 70], arc: RIGHT, anchor: 'floor',
};
const cloudanvil = {
  geometry: (T) => blobsGeometry(T, ANVIL),
  material: (ctx) => cloudMass(ctx, { glow: 0.45, scaleK: 0.09 }),
  weight: 0.9, radius: 1.2, size: [10, 18], reach: [6, 70], arc: LEFT, anchor: 'floor',
};
const farstorm = {
  geometry: (T) => blobsGeometry(T, STORM, true),
  material: (ctx) => cloudMass(ctx, { vein: true, glow: 1, dark: 0.82, scaleK: 0.045, extent: 80 }),
  weight: 0.5, radius: 1.6, size: [34, 52], reach: [150, 230], arc: RIGHT, anchor: 'floor', spin: false,
};
const skyhalo = {
  geometry: (T) => new T.RingGeometry(0.5, 1, 72, 1),
  material: haloMaterial,
  weight: 0.5, radius: 1, size: [16, 32], reach: [50, 130], arc: [0.3, Math.PI - 0.3], anchor: 'camera', spin: false, extras: true,
};
const sunrays = {
  geometry: raysGeometry,
  material: raysMaterial,
  weight: 0.8, radius: 0.35, size: [26, 46], reach: [4, 70], arc: [0, 0.1], anchor: 'floor', extras: true,
};

/** The seeded pulse at time `t`: slots of 4.3 s, a pulse in some of them, a short double flicker (0 to 1). Pure. */
export function pulseAt(seed, t) {
  const slot = Math.floor(t / 4.3);
  if (h3(seed * 0.37 + slot, 3.1, 11.7) > 0.42) return 0;
  const at = slot * 4.3 + h3(seed * 0.37 + slot, 6.2, 11.7) * 3.2;
  const a = t - at;
  if (a < 0 || a > 0.9) return 0;
  const second = a > 0.22 ? Math.exp(-(a - 0.22) * 9) * 0.7 : 0;
  return Math.max(Math.exp(-a * 13), second);
}

/** One step of the flash: it decays by `dt`, a snare event (`snare` count in this frame) re-lights it by a roll, and over a
 * loud passage the seeded pulse lifts it; `level` is the Motion level (0 holds it dark; the light itself is `state.flash` times
 * the level, which the life writes, so Calm halves the light at any frame rate). */
export function flashStep(state, dt, snare, level, loud, seed, t) {
  state.flash *= Math.exp(-dt * 9);
  if (level <= 0) {
    state.flash = 0;
    return state.flash;
  }
  for (let i = 0; i < snare; i++) {
    state.count++;
    if (h3(seed, state.count, 5.3) < 0.3) state.flash = Math.max(state.flash, 0.7 + 0.3 * h3(seed, state.count, 8.1));
  }
  const gate = Math.min(Math.max((loud - 0.1) / 0.2, 0), 1);
  state.flash = Math.max(state.flash, pulseAt(seed, t) * gate);
  return state.flash;
}

/** The lightning: one uniform the storms, the pillars and the sea read. The kit puts the fill's root in the backdrop's layer. */
const lightning = () => {
  const state = { flash: 0, count: 0, seed: 0, uniform: null, seen: 0 };
  return {
    name: 'lightning',
    build(ctx, seed, kit) {
      state.seed = hashStr(`sky-flash:${seed}`) % 1000;
      state.flash = 0;
      state.count = 0;
      state.uniform = ctx.S ? flashOf(ctx) : null;
      // the pieces draw with the sea (the backdrop's layer, depth against its swells); the root is never culled
      kit.root.traverse((o) => o.layers?.set(BACK_LAYER));
      kit.root.frustumCulled = false;
      state.seen = kit.root.children.length;
    },
    update(ctx, frame, kit) {
      // a kind the kit adds later (the effects kinds of a build made with them off) joins the backdrop too
      const kids = kit.root.children;
      if (kids.length !== state.seen) {
        for (let i = 0; i < kids.length; i++) kids[i].layers.set(BACK_LAYER);
        state.seen = kids.length;
      }
      let snares = 0;
      if (frame.events && !frame.cues?.mute && !frame.cues?.pause) {
        for (let i = 0; i < frame.events.length; i++) {
          const e = frame.events[i];
          if (e.type === 'snare' || e.type === 'peak') snares++;
        }
      }
      const t = frame.u?.time ?? 0;
      const quiet = frame.cues?.mute || frame.cues?.pause;
      const level = quiet ? 0 : frameLevel(frame);
      flashStep(state, Math.min(frame.dt ?? 0, 0.25), snares, level, frame.u?.loud ?? 0, state.seed, t);
      // 0.46.0 5.18 hook: a held time (stutter, dt 0) shows no lightning; a flash frozen there held the picture white
      if (state.uniform) state.uniform.value = (frame.dt ?? 0) > 0 ? state.flash * level : 0;
    },
    dispose() {
      if (state.uniform) state.uniform.value = 0;
    },
  };
};

export const surfaces = {
  cloudsea, cloudcanyon, nightsea, lowsun,
};

export default registerFill('sky', {
  surfaces,
  pieces: {
    skyisle, cloudpillar, cloudanvil, farstorm, skyhalo, sunrays,
  },
  life: [lightning],
});
