/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The sky world: a sea of cloud drawn from the land's height field, reached by climbing past the hills (the
// journey `climb`). The land, the river and the flora are hidden; the sea is a grid of its own that follows the
// camera and takes the land's smooth height (the same terrain nodes, three octaves) at each vertex: the hills
// are the swells, the river's bed is a clear lane through the cloud, and billows of noise ride on top. The sky
// layer stays (the dome, the sun, the clouds above); the camera flies the river's line a little above the highest
// swell. Its extras (a rung of the budget's `wfx`): puffs of cloud drifting in the air, which give the sea depth.
//
//   SEA                       the sea's numbers: `follow` (the share of the land's height the swells keep at the
//                             foot of a hill), `cap` (the height they level off at: a cliff is a swell, not a
//                             wall), `puff` (the billows' height), `lift` (how far above the land's own
//                             clearance the camera flies), `reach` the grid's half-width, `grid` its cells,
//                             `snap` how far the camera moves before the grid does, `warp` the exponent that spreads
//                             the grid's cells (finer near the camera, 4 to 10 units at mid and far range),
//                             `grey` how far the sky and ambient light of the sea are pulled to grey
//   greyOf(rgb, k)            the colour `k` of the way to its luma (the shader's `greyed`, the same sum)
//   seaLevel(h, puff)         the height of the sea over land of height `h`, `puff` the billow (0 to 1); the
//                             vertex stage's own sum
//   CLIMB, climbMove(pose, k, reverse)
//                             the camera's move of the journey `climb` (vj/journey.js `MOVES.climb`): a lift with
//                             the gaze rising, nothing at either end
//   createSky()               the module (worlds/index.js); `look()` says the numbers of this seed's sea

import { hashStr, mulberry } from '../rng.js';
import { addBody, createField, removeBody } from './field.js';

export const SEA = Object.freeze({
  follow: 0.8, cap: 9, puff: 3, lift: 11, reach: 330, grid: 144, snap: 8, warp: 2.1, grey: 0.6,
});

/** `rgb` pulled `k` of the way to its own grey (the Rec. 601 luma): the sea's sky and ambient terms use `SEA.grey`, so the cloud
 * reads white in the sun with the palette's tint in the shade, not a tinted water. */
export const greyOf = ([r, g, b], k) => {
  const l = 0.299 * r + 0.587 * g + 0.114 * b;
  return [r + (l - r) * k, g + (l - g) * k, b + (l - b) * k];
};

export const seaLevel = (h, puff) => SEA.cap * (1 - Math.exp((-SEA.follow * Math.max(h, 0)) / SEA.cap)) + SEA.puff * puff;

export const CLIMB = Object.freeze({
  lift: 26, pitch: 20, roll: 0.05, fov: 5,
});

/** The bump of a move: 0 at both ends, 1 in the middle, flat at each. */
export const bump = (k) => {
  const s = 1 - Math.abs(2 * k - 1);
  return s * s * (3 - 2 * s);
};

export function climbMove(pose, k, reverse) {
  const b = bump(k);
  pose.y += CLIMB.lift * b;
  pose.lookY += (CLIMB.lift + CLIMB.pitch) * b;
  // a lean into the climb that rights itself at the middle and leans out the other way after it
  const lean = k < 0.5 ? bump(2 * k) : -bump(2 * k - 1);
  pose.roll += (reverse ? -1 : 1) * CLIMB.roll * lean;
  pose.fov += CLIMB.fov * b;
}

export const createSky = () => {
  let body = null;
  let extras = null;
  let read = false;
  let look = null;
  let centre = null;
  /** Puffs of cloud in the air (once, at the world's first frame, with `wfx` on): soft billboards in a wide box round
   * the camera, none close enough to blot the view. */
  const makeExtras = (ctx) => {
    const { S } = ctx;
    const { env } = ctx.shading;
    const field = createField(ctx, {
      count: 220, box: [260, 36, 260], salt: 3, mode: 'world', size: [10, 26], wrapY: true,
      colour: (h) => S.mix(S.vec3(1, 1, 1), env.albT, 0.3).mul(S.mix(S.float(0.8), S.float(1.1), h)).mul(env.sunI.mul(0.35).add(0.75)),
      alpha: 0.32, near: [14, 44], additive: false,
    });
    field.seed(look.warm * 10);
    extras = field;
    addBody(ctx, field.object);
  };
  return Object.freeze({
    name: 'sky',
    off: Object.freeze(['land', 'river', 'flora']),
    journey: Object.freeze({ from: 'ground', kind: 'climb' }),
    flight: (terrain) => ({
      flightX: (z) => (terrain.ground?.flightX ?? terrain.riverX)(z), // 0.43.0 2.2a hook: the ground's line
      flightY: (z) => SEA.lift + 1.2 * Math.sin(z / 90),
      // the sea's top at a place (the journey camera stays over it while a climb moves it)
      floorAt: (x, z) => seaLevel(terrain.height(x, z, 3), 1),
    }),

    /** The numbers of the seed's sea (for the checks and the readout). */
    look: () => look,

    build(ctx, seed) {
      const { T, S, lib, u } = ctx;
      const sh = ctx.shading;
      const { env } = sh;
      const rng = mulberry(hashStr(`sky:${seed}`));
      look = {
        scale: 0.8 + rng() * 0.45, amp: 0.75 + rng() * 0.25, drift: -0.5 + rng(), warm: rng(),
      };
      const {
        Fn, float, vec2, vec3, vec4, max, normalize, dot, mix, pow, exp, length, sign, abs,
        positionGeometry, positionWorld, cameraPosition, uniform,
      } = S;
      const lumaW = vec3(0.299, 0.587, 0.114);
      const greyed = (c) => mix(vec3(dot(c, lumaW)), c, 1 - SEA.grey);
      const uScale = uniform(look.scale);
      const uAmp = uniform(look.amp);
      const uDrift = uniform(look.drift);
      const uWarm = uniform(look.warm);
      centre = uniform(new T.Vector2());
      const hLow = ctx.land.nodes.height(3, { cells: false }); // 0.43.0 2.2b hook
      const g = positionGeometry;
      const swing = (a) => sign(a).mul(pow(abs(a), SEA.warp)).mul(SEA.reach);
      const x = swing(g.x).add(centre.x);
      const z = swing(g.z).add(centre.y);
      // billows fade out toward the grid's rim, where its cells are widest
      const rim = max(abs(g.x), abs(g.z));
      const soft = float(1).sub(sh.sst(0.45, 1, rim).mul(0.65));
      const lo = lib.vn(vec3(x.mul(0.055).mul(uScale), u.time.mul(0.03), z.mul(0.055).mul(uScale)));
      const hi = lib.vn(vec3(x.mul(0.17).mul(uScale).add(9.2), u.time.mul(0.05), z.mul(0.17).mul(uScale)));
      const puff = lo.mul(0.65).add(hi.mul(0.35)).mul(soft);
      const y = float(SEA.cap).mul(float(1).sub(exp(max(hLow(x, z), 0).mul(-SEA.follow / SEA.cap)))).add(puff.mul(SEA.puff).mul(uAmp));
      const placed = vec3(x, y, z);
      const material = new T.MeshBasicNodeMaterial();
      material.side = T.DoubleSide;
      material.positionNode = placed;
      material.colorNode = Fn(() => {
        const p = positionWorld;
        const V = p.sub(cameraPosition);
        const dist = length(V);
        const vd = V.div(dist);
        const t = u.time;
        const a = sh.nd2(p.xz.mul(0.05).mul(uScale).add(vec2(t.mul(0.012).mul(uDrift), 0)));
        const b = sh.nd2(p.xz.mul(0.14).mul(uScale).add(vec2(5.2, t.mul(-0.02))));
        const nrm = normalize(vec3(a.y.mul(0.6).add(b.y.mul(0.4)).mul(-2.4), 1, a.z.mul(0.6).add(b.z.mul(0.4)).mul(-2.4)));
        const wrap = dot(nrm, env.sunDir).mul(0.5).add(0.5);
        const dif = wrap.mul(wrap);
        const body0 = a.x.mul(0.6).add(b.x.mul(0.4));
        const alb = mix(vec3(1, 1, 1), env.albT, mix(float(0.08), float(0.22), uWarm));
        const ao = mix(float(0.62), float(1), sh.sst(-1, 12, p.y)).mul(body0.mul(0.3).add(0.85));
        const sun = env.sunC.mul(env.sunI);
        const sky = greyed(env.zenC.mul(0.9).add(env.horC.mul(0.5)));
        const col = alb.mul(sun.mul(dif).mul(1.5).add(greyed(env.ambC).mul(nrm.y.mul(0.4).add(0.7)).mul(1.6)).add(sky.mul(1.4)))
          .mul(ao)
          .add(alb.mul(sun).mul(pow(max(dot(vd, env.sunDir), 0), 5)).mul(0.45))
          .mul(u.loud.mul(0.25).add(1)).toVar();
        col.assign(sh.fog(col, V, dist, p.y, float(0)));
        col.assign(mix(col, sh.fogCol(vd).mul(1.3).add(sun.mul(0.03)), sh.sst(SEA.reach * 0.7, SEA.reach * 1.05, dist)));
        return vec4(lib.frost(col, u.frost).mul(u.fade), 1);
      })();
      const geometry = new T.PlaneGeometry(2, 2, SEA.grid, SEA.grid);
      geometry.rotateX(-Math.PI / 2);
      const mesh = new T.Mesh(geometry, material);
      body = mesh;
      addBody(ctx, mesh);
      extras = null;
      read = false;
    },

    update(ctx, f) {
      ctx.land.sync(f);
      centre.value.set(Math.round(f.cam.x / SEA.snap) * SEA.snap, Math.round(f.cam.z / SEA.snap) * SEA.snap);
      if (read) return;
      read = true;
      if (f.wfx) makeExtras(ctx);
    },

    dispose(ctx) {
      if (body) removeBody(ctx, body);
      if (extras) removeBody(ctx, extras.object);
      body = null;
      extras = null;
    },
  });
};
