/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The storm atmosphere: a low ceiling of dark cloud, rain falling through the view, the sky and the land gone dim and
// grey, and lightning on loud hits: a fork of light from the cloud to the ground, and a white flash over the land. The
// rain is one instanced draw, the cloud deck one dome; the flash (a screen quad) runs only with the world effects
// (`ctx.atmo.wfx`). A hit is a `peak` the director marks as a flash or a kick of amplitude 0.75 or more, a second or
// more after the last bolt, while the music is loud; none at Motion Still or in reduced motion (`frame.u.light` and the
// VJ's level are 0), half as bright in Calm. A still carries no events: it shows the cloud and the rain.
//
//   createStorm()   the module `{ name, build(ctx, seed), update(ctx, frame, k), dispose(ctx), warm(ctx, on), extras }`
//   boltDue(events, level, loud, since, k)
//                   whether a bolt falls this step
//   flashAt(age)    the flash's envelope (0 to 1) `age` seconds after a bolt: a bright start, a gap, a second glow
//   strikeFork(out, seed, index, at)
//                   write one fork's segments into the table `out` (Float32Array, 8 floats a segment: two ends, each
//                   `x, y, z, width`); `at` is `{ x, z, groundY, topY }`; returns the segments written

import { BACK_LAYER } from '../../tsl/post.js';
import {
  cloudDeck, flashQuad, forkMesh, rainMesh,
} from '../../tsl/atmosphere.js';
import { hashStr, mulberry } from '../../rng.js';
import { RAIN_MAX, rainAmount } from '../atmosphere-kinds.js';

/** The segments of the fork's table: the trunk's, and three branches'. */
export const SEGMENTS = 40;
const TRUNK = 16;
const BRANCH = 5;

/** The least gap between two bolts, seconds; a bolt's flash length; the loudness a bolt needs. */
export const BOLT = Object.freeze({ gapS: 1.2, lengthS: 0.5, loud: 0.3, kick: 0.75 });

/** The flash's brightness at `age` seconds after a bolt (0 after its length). */
export function flashAt(age) {
  if (age < 0 || age > BOLT.lengthS) return 0;
  const first = Math.exp(-age * 16);
  const second = age > 0.11 ? 0.6 * Math.exp(-(age - 0.11) * 14) : 0;
  return Math.min(1, Math.max(first, second));
}

/**
 * Whether a bolt falls this step: `events` (the director's) carry a peak marked as a flash or a kick of amplitude
 * `BOLT.kick` or more, the Motion `level` is above 0 (none at Still or in reduced motion), the music is `loud` enough, a
 * bolt is `BOLT.gapS` or more behind (`since`) and the roll-in `k` is past half.
 */
export function boltDue(events, level, loud, since, k) {
  if (!(level > 0) || loud < BOLT.loud || since < BOLT.gapS || k <= 0.5 || !events) return false;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if ((e.type === 'peak' && e.flash !== false) || (e.type === 'kick' && (e.amp ?? 0) >= BOLT.kick)) return true;
  }
  return false;
}

/** The Motion level a frame asks (the VJ's and the rig's, the lower). */
const levelOf = (frame) => Math.min(frame.vj?.level ?? 1, frame.u?.light ?? 1);

/**
 * One fork's segments written into `out`: a trunk of `TRUNK` segments from the cloud to the ground that wanders by up to
 * a tenth of its height a step (seeded by `seed` and `index`), and three branches that leave it and wander off. The
 * rest of the table is zeroed (a zero width draws nothing).
 */
export function strikeFork(out, seed, index, at) {
  const rng = mulberry(hashStr(`fork:${seed}:${index}`));
  out.fill(0);
  let n = 0;
  const width = 0.1 + 0.004 * Math.hypot(at.x, at.z);
  const put = (ax, ay, az, aw, bx, by, bz, bw) => {
    const o = n * 8;
    out[o] = ax; out[o + 1] = ay; out[o + 2] = az; out[o + 3] = aw;
    out[o + 4] = bx; out[o + 5] = by; out[o + 6] = bz; out[o + 7] = bw;
    n++;
  };
  const height = at.topY - at.groundY;
  const step = height / TRUNK;
  let x = at.x;
  let y = at.topY;
  let z = at.z;
  const forks = [];
  for (let i = 0; i < TRUNK; i++) {
    const nx = at.x + (rng() - 0.5) * step * 2.2 * Math.sin((i / TRUNK) * Math.PI);
    const nz = at.z + (rng() - 0.5) * step * 2.2 * Math.sin((i / TRUNK) * Math.PI);
    const ny = y - step;
    const k = i / TRUNK;
    put(x, y, z, width * (1.3 - 0.6 * k), nx, ny, nz, width * (1.3 - 0.6 * (k + 1 / TRUNK)));
    if (i > 3 && i < TRUNK - 2 && forks.length < 3 && rng() < 0.35) forks.push([nx, ny, nz]);
    x = nx;
    y = ny;
    z = nz;
  }
  for (const [bx, by, bz] of forks) {
    const dir = rng() < 0.5 ? -1 : 1;
    let px = bx;
    let py = by;
    let pz = bz;
    for (let i = 0; i < BRANCH; i++) {
      const qx = px + dir * step * (0.5 + rng() * 0.6);
      const qy = py - step * (0.35 + rng() * 0.5);
      const qz = pz + (rng() - 0.5) * step;
      put(px, py, pz, width * 0.55 * (1 - i / BRANCH), qx, qy, qz, width * 0.55 * (1 - (i + 1) / BRANCH));
      px = qx;
      py = qy;
      pz = qz;
    }
  }
  return n;
}

export function createStorm() {
  let parts = null;
  const table = new Float32Array(SEGMENTS * 8);
  return {
    name: 'storm',
    extras: true,

    build(ctx, seed) {
      const { atmo } = ctx;
      const count = ctx.gpu?.tier === 'webgl2' ? 720 : 1100;
      const rain = rainMesh(ctx, { count, fullAt: RAIN_MAX });
      const deck = cloudDeck(ctx, { backLayer: BACK_LAYER });
      const fork = forkMesh(ctx, SEGMENTS);
      const flash = atmo.wfx ? flashQuad(ctx) : null;
      fork.mesh.visible = atmo.warm === true;
      // the backdrop layer is not the compile camera's: the deck is on the main one while it is made only to be compiled
      if (atmo.warm === true) deck.mesh.layers.set(0);
      if (flash) flash.mesh.visible = atmo.warm === true;
      atmo.root.add(deck.mesh, rain.mesh, fork.mesh);
      if (flash) atmo.root.add(flash.mesh);
      parts = {
        rain, deck, fork, flash, seed, strikes: 0, age: 9, since: 9,
      };
    },

    warm(ctx, on) {
      if (!parts) return;
      parts.deck.mesh.layers.set(on ? 0 : BACK_LAYER);
      parts.fork.mesh.visible = on || parts.age < BOLT.lengthS;
      if (parts.flash) parts.flash.mesh.visible = on || parts.age < BOLT.lengthS;
    },

    update(ctx, frame, k) {
      if (!parts) return;
      const { env, u, atmo } = ctx;
      const dt = frame.dt ?? 0;
      const level = levelOf(frame);
      const loud = frame.u?.loud ?? 0;
      parts.since += dt;
      parts.age += dt;
      if (boltDue(frame.events, level, loud, parts.since, k)) {
        parts.since = 0;
        parts.age = 0;
        const cam = frame.cam;
        const yaw = Math.atan2(cam.lookX - cam.x, cam.lookZ - cam.z)
          + (mulberry(hashStr(`bolt:${parts.seed}:${parts.strikes}`))() - 0.5) * 1.3;
        const dist = 70 + mulberry(hashStr(`bolt:d:${parts.seed}:${parts.strikes}`))() * 90;
        const x = cam.x + Math.sin(yaw) * dist;
        const z = cam.z + Math.cos(yaw) * dist;
        const ground = ctx.terrain?.height?.(x, z);
        strikeFork(table, parts.seed, parts.strikes, {
          x, z, groundY: Number.isFinite(ground) ? ground : cam.y - 8, topY: cam.y + 75,
        });
        parts.fork.points.write(table);
        parts.strikes++;
      }
      // 0.46.0 5.18 hook: a held time (stutter, dt 0) shows no lightning; a flash frozen there held the picture white
      const flash = level > 0 && dt > 0 ? flashAt(parts.age) * Math.min(1, level) : 0;
      parts.fork.level.value = flash;
      parts.fork.mesh.visible = flash > 0.01;
      if (parts.flash) {
        parts.flash.level.value = flash;
        parts.flash.mesh.visible = flash > 0.01;
      }
      parts.rain.amount.value = rainAmount(k, loud);
      parts.deck.uniforms.cover.value = k;
      parts.deck.uniforms.lit.value = flash * 0.9;
      parts.deck.uniforms.dark.value = 1 - 0.4 * k;
      parts.deck.mesh.position.set(frame.cam.x, frame.cam.y, frame.cam.z);
      if (env) {
        // the sky goes overcast, dim and grey; a flash lights it all
        env.cloud.value = Math.max(env.cloud.value, k);
        env.stars.value *= 1 - k;
        env.sunI.value *= 1 - 0.65 * k;
        env.fogD.value *= 1 + 0.9 * k;
        env.fogT.value.setRGB(0.62, 0.68, 0.78);
        env.fogK.value = Math.max(env.fogK.value, 0.65 * k);
      }
      if (u?.dim) u.dim.value = Math.max(u.dim.value, 0.34 * k) * (1 - 0.95 * flash);
      atmo.k = k;
    },

    dispose(ctx) {
      if (!parts) return;
      const { atmo } = ctx;
      // a build made ahead (`atmo.held`) hands its frees to the world runtime, which defers them until the compile that
      // reads them has settled; freeing a render object or the fork's table at once frees the programs in flight
      const held = atmo.held ?? null;
      for (const mesh of [parts.deck.mesh, parts.rain.mesh, parts.fork.mesh, parts.flash?.mesh]) {
        if (!mesh) continue;
        atmo.root.remove(mesh);
        if (held) held.push(mesh.geometry, mesh.material, mesh);
        else {
          mesh.geometry.dispose();
          mesh.material.dispose();
          mesh.dispose?.();
        }
      }
      if (held) held.push(parts.fork.points);
      else parts.fork.points.dispose();
      parts = null;
    },
  };
}
