/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Paper lanterns that have been let go: each a paper bag over a small flame, open below, taller than it is wide, with thin hoops that show dark
// against the light in it. They rise slowly past the flight and drift with the wind, near ones and far ones. A guest of the drawn places
// (proto/guests.js) alone: no visit to another world has them. The paper takes a colour of the scene's set, the flame the one the page's fires
// have on this visit (`ctx.lib.own('heat')`). They leave the scene's light as it is but for a little of the flames' warmth low in the air.
// Two instanced draws: the bags (solid, so what stands before them hides them) and a soft light round each (added on the picture).
//
//   createLanterns()   the module `{ name, build(ctx, seed), update(ctx, frame, k), dispose(ctx), extras }` (layers/atmosphere.js)
//   LANTERNS           the numbers

import { countOf, release, seedNumber, windOf } from './drift.js';
import { manyOf } from '../../shapes.js';

export const LANTERNS = Object.freeze({
  /** How many there are in the box round the camera (on WebGPU and on WebGL2), and the box: `radius` to each side, ahead and behind, and its height, units. */
  count: Object.freeze([104, 80]),
  radius: 58,
  height: 42,
  /** How fast they rise and drift, units a second, and how wide a bag is, units. */
  rise: 0.75,
  wind: 0.8,
  size: Object.freeze([0.8, 1.5]),
  /** The flight's own way is left free: a lantern shrinks away within so many units of the camera, and none is nearer than this to the line it flies. */
  near: Object.freeze([6, 13]),
  lane: 3.6,
  paper: Object.freeze({ levels: Object.freeze({ main: [0.8, 0.12], second: [0.72, 0.13], accent: [0.85, 0.12], dark: [0.3, 0.05] }), vivid: 0.5 }),
});

/** A bag's outline from the hoop at its mouth to the closed top: `[radius, height]`, of a bag one unit wide. */
const OUTLINE = Object.freeze([[0.36, -0.62], [0.4, -0.6], [0.45, -0.3], [0.5, 0.05], [0.49, 0.36], [0.4, 0.58], [0.2, 0.69], [0, 0.71]]);

export function createLanterns() {
  let parts = null;
  return {
    name: 'lanterns',
    extras: false,

    build(ctx, seed) {
      const { T, S, lib, u, atmo } = ctx;
      const {
        float, vec2, vec3, vec4, fract, sin, cos, mix, abs, max, min, smoothstep, length, normalize, dot, positionGeometry, normalGeometry, instanceIndex, cameraPosition,
        cameraViewMatrix, cameraProjectionMatrix, uniform, uv, varying,
      } = S;
      const L = LANTERNS;
      const count = countOf(ctx, ...L.count);
      const amount = uniform(1);
      const seedU = uniform(seedNumber('lanterns', seed));
      const wind = uniform(new T.Vector2(...windOf('lanterns', seed, L.wind, 0.4)));
      const tones = lib.tones(`lanterns:${seed}`, L.paper);
      const heat = lib.own('heat');
      const level = ctx.u.to?.weather ?? u;
      const id = float(instanceIndex);
      const h = (k) => lib.h11(id.add(seedU.mul(31.7)).add(k * 37.31 + 5.3));
      const t = u.time;
      const box = L.radius * 2;
      const beside = L.radius - L.lane;
      const pace = h(6).mul(0.6).add(0.7);
      const wrap = (p, c) => fract(p.sub(c).div(box)).sub(0.5).mul(box);
      // (each keeps to its own side of the flight)
      const out = fract(h(2).mul(beside).add(t.mul(wind.x).mul(pace)).sub(cameraPosition.x).div(beside));
      const side = h(14).greaterThan(0.5);
      const rx = S.select(side, out, out.sub(1)).mul(beside).add(S.select(side, float(L.lane), float(-L.lane))).add(sin(t.mul(0.31).add(h(7).mul(6.28))).mul(0.8));
      const rz = wrap(h(3).mul(box).add(t.mul(wind.y).mul(pace)), cameraPosition.z).add(cos(t.mul(0.27).add(h(8).mul(6.28))).mul(0.8));
      const up = fract(h(1).add(t.mul(L.rise).mul(pace).div(L.height)));
      const rel = vec3(rx, up.sub(0.42).mul(L.height), rz);
      const wall = float(1).sub(smoothstep(0.78, 0.98, max(abs(rx), abs(rz)).div(L.radius))).mul(smoothstep(L.lane, L.lane + 2.2, abs(rx)));
      // it is let go below and goes out of sight above by growing small
      const there = min(smoothstep(0, 0.1, up), float(1).sub(smoothstep(0.88, 1, up))).mul(wall).mul(smoothstep(...L.near, length(rel))).mul(smoothstep(0, 0.12, amount.sub(h(5).mul(0.9))));
      const wide = h(4).mul(L.size[1] - L.size[0]).add(L.size[0]).mul(there);
      // it swings a little, the mouth lagging behind the top
      const tilt = vec2(sin(t.mul(0.7).add(h(9).mul(6.28))), cos(t.mul(0.6).add(h(10).mul(6.28)))).mul(0.1).add(wind.mul(0.09));
      const g = positionGeometry;
      const bent = vec3(g.x.add(tilt.x.mul(g.y)), g.y, g.z.add(tilt.y.mul(g.y)));
      const centre = cameraPosition.add(rel);
      const at = centre.add(bent.mul(wide));
      const flicker = varying(sin(t.mul(7.3).add(h(11).mul(40))).mul(0.05).add(sin(t.mul(3.1).add(h(12).mul(40))).mul(0.06)).add(0.92).add(level.mid.mul(0.45)), 'lanternF');
      const kind = varying(h(13), 'lanternK');
      const far = varying(smoothstep(24, 74, length(rel)), 'lanternD');
      const paper = select3(S, kind, tones.main, tones.accent, tones.second);

      const bag = new T.MeshBasicNodeMaterial();
      bag.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(at, 1)));
      bag.side = T.DoubleSide;
      const y = varying(g.y, 'lanternY');
      const turn = varying(vec2(g.x, g.z), 'lanternA');
      const nn = varying(normalGeometry, 'lanternN');
      const seen = varying(normalize(rel), 'lanternV');
      {
        const facing = abs(dot(normalize(nn), normalize(seen)));
        // the flame stands low in it: the paper is brightest there, deeper in colour toward the top and where it is seen at a flat angle
        const low = smoothstep(0.62, -0.6, y);
        const flame = smoothstep(0.5, 0, length(vec2(length(turn).mul(facing.oneMinus().mul(0.6).add(0.2)), y.add(0.42).mul(0.8))));
        const hoop = [-0.34, 0.02, 0.36].reduce((sum, v) => sum.add(smoothstep(0.03, 0.012, abs(y.sub(v)))), float(0)).min(1);
        const seam = smoothstep(0.985, 1, abs(cos(S.atan(turn.y, turn.x).mul(3))));
        const lit = paper.mul(low.mul(0.95).add(0.4)).mul(facing.mul(0.45).add(0.6)).add(mix(heat.main, heat.accent, 0.55).mul(flame.mul(1.15).add(low.mul(0.25))));
        const inside = heat.accent.mul(1.5);
        const col = S.select(S.frontFacing, lit.mul(hoop.mul(0.42).oneMinus()).mul(seam.mul(0.2).oneMinus()), inside).mul(flicker);
        const air = ctx.env?.horC ?? vec3(0.2);
        bag.colorNode = vec4(lib.finish(mix(col, air.mul(0.8), far.mul(0.5)), u).mul(u.fade), 1);
      }
      const bags = manyOf(T, new T.LatheGeometry(OUTLINE.map(([r, v]) => new T.Vector2(r, v)), 18), bag, count);

      const halo = new T.MeshBasicNodeMaterial();
      const seat = cameraViewMatrix.mul(vec4(centre.add(vec3(0, wide.mul(-0.12), 0)), 1));
      halo.vertexNode = cameraProjectionMatrix.mul(vec4(seat.xy.add(g.xy.mul(wide).mul(5.4)), seat.z, 1));
      {
        const d = length(uv().sub(0.5)).mul(2);
        const soft = smoothstep(1, 0, d);
        halo.colorNode = vec4(mix(heat.main, paper, 0.4).mul(soft.mul(soft).mul(soft)).mul(0.24).mul(flicker).mul(far.mul(0.5).oneMinus()).mul(u.fade), 1);
      }
      halo.transparent = true;
      halo.depthWrite = false;
      halo.blending = T.AdditiveBlending;
      const halos = manyOf(T, new T.PlaneGeometry(1, 1), halo, count);
      atmo.root.add(bags, halos);
      bags.name = 'lanterns';
      bag.addEventListener?.('dispose', tones.drop);
      parts = { bags, halos, amount };
    },

    update(ctx, frame, k) {
      if (!parts) return;
      parts.amount.value = k;
      ctx.atmo.k = k;
    },

    dispose(ctx) {
      if (!parts) return;
      release(ctx.atmo, [parts.bags, parts.halos]);
      parts = null;
    },
  };
}

/** One of three colours by the number `x`, 0 to 1. */
function select3(S, x, a, b, c) { return S.select(x.lessThan(0.45), a, S.select(x.lessThan(0.75), b, c)); }
