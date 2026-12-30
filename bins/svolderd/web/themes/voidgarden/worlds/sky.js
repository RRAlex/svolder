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
//                             `grey` how far the sky and ambient light of the sea are pulled to grey, `heap` how wide a heap of
//                             the sheet of cloud (tsl/cloud-sheet.js) lies in it
//   greyOf(rgb, k)            the colour `k` of the way to its luma (the shader's `greyed`, the same sum)
//   seaLevel(h, puff)         the height of the sea over land of height `h`, `puff` the billow (0 to 1); the
//                             vertex stage's own sum
//   CLIMB, climbMove(pose, k, reverse)
//                             the camera's move of the journey `climb` (vj/journey.js `MOVES.climb`): a lift with
//                             the gaze rising, nothing at either end
//   createSky()               the module (worlds/index.js); `look()` says the numbers of this seed's sea
//
// The sea's look along the flight is the fill's surfaces (worlds/fill/sky.js, tsl/sky.js): one shader holds the four, the
// pair on show is the kit's uniforms, so the pair's change is a number. A cloud canyon lifts walls along the flight line
// (the vertex stage: the lane keeps `CANYON.half` clear on each side of the land's own flight line) and sinks the lane's floor.

import { hashStr, mulberry } from '../rng.js';
import { createField } from './field.js';
import { playedBy, seaPlay } from '../tsl/pattern-things.js';
import { plays } from '../tsl/pattern.js';
import fill from './fill/sky.js';
import {
  CANYON, SEA_GREY, SURFACES, billows, blendPair, heapsAt, canyonShareAt, canyonWallAt, flashOf, pairShares, rimColour,
} from '../tsl/sky.js';
import { addBody, removeBody } from '../backdrop.js';
import { sheetOf, sheetReader } from '../tsl/cloud-sheet.js';
import { ease, near as nearTo } from '../num.js';

export const SEA = Object.freeze({
  follow: 0.8, cap: 9, puff: 3, lift: 11, reach: 330, grid: 144, snap: 8, warp: 2.1, grey: SEA_GREY, heap: 15,
});

/** `rgb` pulled `k` of the way to its own grey (the Rec. 601 luma): the sea's sky and ambient terms use `SEA.grey`, so the cloud
 * reads white in the sun with the palette's tint in the shade, not a tinted water. */
export const greyOf = ([r, g, b], k) => {
  const l = 0.299 * r + 0.587 * g + 0.114 * b;
  return [r + (l - r) * k, g + (l - g) * k, b + (l - b) * k];
};

/** The sea shows `SEE` units past the end of the next run (`edge2`): beyond that it is the rim colour, so the change of surface
 * after it (the kit offers three surfaces: the run on show, the next and the one after) is never in view. `SEE` is under the
 * shortest run (128), so what lies up to `edge2 + SEE` is the third surface alone. It eases to a new end at `EASE` a second (a share that does not depend on the frame rate), outward at no more than `REVEAL` a second. */
export const SEE = 100;
export const EASE = 2.5;
const NO_REACH = 1e5;
/** The sea's end grows no faster than `REVEAL` units a second over the camera's own speed `v` (a new run far ahead shows its sea as a front that moves in, whose
 * rim is `40` units wide, never one frame's step across it). */
export const REVEAL = 50;
export const reachEase = (now, target, dt, v = 0) => {
  const next = now + (target - now) * nearTo(dt, EASE);
  return target > now ? Math.min(next, now + (REVEAL + v) * dt) : next;
};

export const seaLevel = (h, puff) => SEA.cap * (1 - Math.exp((-SEA.follow * Math.max(h, 0)) / SEA.cap)) + SEA.puff * puff;

export const CLIMB = Object.freeze({
  lift: 26, pitch: 20, roll: 0.05, fov: 5,
});

/** The bump of a move: 0 at both ends, 1 in the middle, flat at each. */
export const bump = (k) => ease(1 - Math.abs(2 * k - 1));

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
  // the sea and the puffs of the twin made ahead, for the build that follows
  let kept = null;
  let read = false;
  let look = null;
  let centre = null;
  let pairU = null;
  // the kit's surfaces on show as plain numbers (read from `pairU` by `floorAt`)
  const canyonNow = {
    a: 0, b: 0, c: 0, edge: 1e12, edge2: 1e12,
  };
  let reachU = null;
  /** Puffs of cloud in the air (once, at the world's first frame, with `wfx` on): soft billboards in a wide box round
   * the camera, none close enough to blot the view. */
  const makeExtras = (ctx) => {
    const { S } = ctx;
    const { env } = ctx.shading;
    const field = createField(ctx, {
      count: 220, box: [260, 36, 260], salt: 3, mode: 'world', size: [10, 26], wrapY: true,
      colour: (h) => S.mix(S.vec3(1, 1, 1), env.albT, 0.3).mul(S.mix(S.float(0.8), S.float(1.1), h)).mul(env.sunI.mul(0.35).add(0.75)),
      alpha: 0.32, near: [14, 44], additive: false, play: playedBy(ctx, 'sea'),
    });
    field.seed(look.warm * 10);
    extras = field;
    addBody(ctx, field.object);
  };
  return Object.freeze({
    name: 'sky',
    fill,
    off: Object.freeze(['land', 'river', 'flora']),
    journey: Object.freeze({ from: 'ground', kind: 'climb' }),
    flight: (terrain) => {
      const lane = (z) => (terrain.ground?.flightX ?? terrain.riverX)(z);
      return {
        flightX: lane, // the ground's line
        flightY: (z) => SEA.lift + 1.2 * Math.sin(z / 90),
        // the sea's top at a place (the journey camera stays over it while a climb moves it, and the pieces of the fill stand on
        // it): the swell, with the canyon's lane sunk and its walls raised where the surfaces on show hold a canyon (the walls
        // by their mean height)
        floorAt: (x, z) => {
          const sea = seaLevel(terrain.height(x, z, 3), 1);
          let canyon = 0;
          if (pairU) {
            canyonNow.a = pairU.a.value;
            canyonNow.b = pairU.b.value;
            canyonNow.c = pairU.c.value;
            canyonNow.edge = pairU.edge.value;
            canyonNow.edge2 = pairU.edge2.value;
            canyon = canyonShareAt(canyonNow, z);
          }
          if (canyon <= 0) return sea;
          const wall = canyonWallAt(x - lane(z));
          return sea * (1 - canyon * (1 - wall) * CANYON.floor) + canyon * wall * CANYON.height;
        },
      };
    },

    /** The numbers of the seed's sea (for the checks and the readout). */
    look: () => look,

    /** The distance along the flight the sea shows to now (for the checks). */
    reach: () => (reachU ? reachU.value : null),

    build(ctx, seed) {
      const { T, S, lib, u } = ctx;
      const sh = ctx.shading;
      const { env } = sh;
      const rng = mulberry(hashStr(`sky:${seed}`));
      look = {
        scale: 0.8 + rng() * 0.45, amp: 0.75 + rng() * 0.25, drift: -0.5 + rng(), warm: rng(),
      };
      read = false;
      if (kept) {
        ({ body, extras, centre, pairU, reachU } = kept);
        kept = null;
        reachU.value = NO_REACH;
        addBody(ctx, body);
        if (extras) addBody(ctx, extras.object);
        return;
      }
      const {
        Fn, float, vec2, vec3, vec4, max, min, normalize, dot, mix, pow, exp, length, sign, abs,
        positionGeometry, positionWorld, cameraPosition, uniform, varying,
      } = S;
      const lumaW = vec3(0.299, 0.587, 0.114);
      const greyed = (c) => mix(vec3(dot(c, lumaW)), c, 1 - SEA.grey);
      const uScale = uniform(look.scale);
      const uAmp = uniform(look.amp);
      const uDrift = uniform(look.drift);
      const uWarm = uniform(look.warm);
      centre = uniform(new T.Vector2());
      const hLow = ctx.land.nodes.height(3, { cells: false });
      const g = positionGeometry;
      const swing = (a) => sign(a).mul(pow(abs(a), SEA.warp)).mul(SEA.reach);
      const x = swing(g.x).add(centre.x);
      const z = swing(g.z).add(centre.y);
      // billows fade out toward the grid's rim, where its cells are widest
      const rim = max(abs(g.x), abs(g.z));
      const soft = float(1).sub(sh.sst(0.45, 1, rim).mul(0.65));
      // the heaps of the sheet of cloud, drifting, and slower ones that rise and sink under them; the bass lifts them
      sheetOf(T).whole();
      const sheet = sheetReader(T, S);
      const heaps = uScale.div(SEA.heap);
      const onSheet = (p) => p.mul(heaps).add(vec2(u.time.mul(0.016).mul(uDrift), u.time.mul(-0.011)));
      const lo = lib.vn(vec3(x.mul(0.055).mul(uScale), u.time.mul(0.03), z.mul(0.055).mul(uScale)));
      const heaped = sh.sst(0.25, 0.75, sheet(onSheet(vec2(x, z)), 2).x);
      const puff = min(lo.mul(0.3).add(heaped.mul((u.to?.sky ?? u).bass.mul(0.25).add(0.6))), 1).mul(soft);
      // the fill's surfaces on show (the kit's uniforms: this run's `a` before `edge`, the next run's `b` up to `edge2`, `c` after it); a world
      // without the kit, or with no fill, shows the cloud sea
      const pair = ctx.fill?.uniforms?.() ?? null;
      pairU = pair;
      // where the sea ends along the flight (world |z|): far past the rim with no fill, the next run's end plus `SEE` with one
      // (the shader's own name for it: a compile still running as the scene is left finds it)
      const reach = uniform(NO_REACH);
      reachU = reach;
      const shown = float(1).sub(sh.sst(reach.sub(40), reach, abs(z)));
      const lane = (zz) => (ctx.land.nodes.groundX ? ctx.land.nodes.groundX(zz) : float(0));
      const isOn = (idx, i) => float(1).sub(S.step(0.5, abs(idx.sub(i))));
      let canyon = float(0);
      let wallK = float(0);
      if (pair) {
        // the canyon's share along the flight (the surface on show at the pixel's z), blended like the colour
        const { wa, wb, wc } = pairShares(S, pair, z);
        const at = SURFACES.indexOf('cloudcanyon');
        canyon = wa.mul(isOn(pair.a, at)).add(wb.mul(isOn(pair.b, at))).add(wc.mul(isOn(pair.c, at))).mul(shown);
        wallK = sh.sst(CANYON.half, CANYON.half + CANYON.wall, abs(x.sub(lane(z))));
      }
      const wallAmount = canyon.mul(wallK);
      const swell = float(SEA.cap).mul(float(1).sub(exp(max(hLow(x, z), 0).mul(-SEA.follow / SEA.cap)))).add(puff.mul(SEA.puff).mul(uAmp));
      const wallTop = lo.mul(0.4).add(0.8);
      const y = swell.mul(float(1).sub(canyon.mul(float(1).sub(wallK)).mul(CANYON.floor))).add(wallAmount.mul(CANYON.height).mul(wallTop));
      const wall = varying(wallAmount, 'skyWall');
      // where a place of it lies on the sheet (a wall stands: its height is laid along the sheet too, so that nothing is drawn out down its face)
      const laid = onSheet(vec2(x.add(y.mul(wallAmount).mul(sign(x.sub(lane(z)))).mul(0.9)), z));
      const place = varying(laid, 'skyLaid');
      const round = varying(heapsAt(ctx, sheet, laid), 'skyRound');
      const placed = vec3(x, y, z);
      const flash = flashOf(ctx);
      const played = plays('sea') ? seaPlay(ctx) : null;
      const surfaceFns = Object.values(fill.surfaces);
      const material = new T.MeshBasicNodeMaterial();
      material.side = T.DoubleSide;
      material.positionNode = placed;
      material.colorNode = Fn(() => {
        const p = positionWorld;
        const V = p.sub(cameraPosition).toVar();
        const dist = length(V).toVar();
        const vd = V.div(dist).toVar();
        const {
          slope, nrm, body0, small, open,
        } = billows(ctx, sheet, place, vd, round);
        const alb = mix(vec3(1, 1, 1), env.albT, mix(float(0.08), float(0.22), uWarm)).toVar();
        const sun = env.sunC.mul(env.sunI).toVar();
        const sky = greyed(env.zenC.mul(0.9).add(env.horC.mul(0.5))).toVar();
        const w = {
          p, V, dist, vd, nrm, slope, body0, small, open, alb, wall, sun, sky, amb: greyed(env.ambC).toVar(), flash, rim: SEA.reach,
        };
        const plain = pair ? blendPair(ctx, w, pair, surfaceFns) : surfaceFns[0](ctx, w);
        const col = played ? played(plain, { p, body: body0, dist }) : plain;
        const hidden = mix(col, rimColour(ctx, vd), sh.sst(reach.sub(40), reach, abs(p.z)));
        return vec4(lib.frost(hidden, u.frost).mul(u.fade), 1);
      })();
      const geometry = new T.PlaneGeometry(2, 2, SEA.grid, SEA.grid);
      // (its rows run from the near side to the far one, the way the flight goes: what a heap hides is not shaded)
      geometry.rotateX(Math.PI / 2);
      const mesh = new T.Mesh(geometry, material);
      body = mesh;
      addBody(ctx, mesh);
      extras = null;
    },

    /** The world made ahead on `stage` is about to be built for real: what it compiled leaves the stage for that build. */
    handOver(stage) {
      if (!body) return;
      kept = {
        body, extras, centre, pairU, reachU,
      };
      stage.scene.remove(body);
      if (extras) stage.scene.remove(extras.object);
      body = null;
      extras = null;
    },

    update(ctx, f) {
      ctx.land.sync(f);
      centre.value.set(Math.round(f.cam.x / SEA.snap) * SEA.snap, Math.round(f.cam.z / SEA.snap) * SEA.snap);
      // a visit with no fill built shows the cloud sea, whatever the last world pair was
      if (pairU && !ctx.fill.live) {
        pairU.a.value = 0;
        pairU.b.value = 0;
        pairU.c.value = 0;
        reachU.value = NO_REACH;
      } else if (pairU) {
        reachU.value = reachU.value >= NO_REACH ? pairU.edge2.value + SEE : reachEase(reachU.value, pairU.edge2.value + SEE, Math.min(f.dt ?? 0, 0.25), f.cam.v ?? 0);
      }
      if (read) return;
      read = true;
      if (f.wfx) {
        if (!extras) makeExtras(ctx);
      } else if (extras) {
        removeBody(ctx, extras.object);
        extras = null;
      }
    },

    dispose(ctx) {
      if (body) removeBody(ctx, body);
      if (extras) removeBody(ctx, extras.object);
      body = null;
      extras = null;
      pairU = null;
      reachU = null;
    },
  });
};
