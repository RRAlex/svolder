/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A great flock of birds before the evening sky, a cloud of hundreds that stretches, folds and turns on itself ahead of the flight and well over
// it. A guest of the drawn places (proto/guests.js) alone. It comes in from far off and goes back there. The birds are dark against a light sky
// and pale against a dark one; they wheel wave by wave through the flock, wider with the middle of the music. The scene's light stays as it is.
// One instanced draw of flat cards that face the camera.
//
//   createBirds()   the module `{ name, build(ctx, seed), update(ctx, frame, k), dispose(ctx), extras }` (layers/atmosphere.js)
//   BIRDS           the numbers

import { countOf, release, seedNumber } from './drift.js';
import { manyOf } from '../../shapes.js';

export const BIRDS = Object.freeze({
  /** How many (on WebGPU and on WebGL2), half a wing span, and half the flock's width, height and depth, units. */
  count: Object.freeze([760, 460]),
  wing: 0.4,
  spread: Object.freeze([19, 6.5, 12]),
  /** Where the flock's middle is: so far ahead and over the camera, and how far it swings about there, units; how much farther off it begins. */
  ahead: 58,
  up: 14,
  swing: Object.freeze([20, 5, 12]),
  from: Object.freeze([120, 34]),
});

export function createBirds() {
  let parts = null;
  return {
    name: 'birds',
    extras: false,

    build(ctx, seed) {
      const { T, S, lib, u, atmo } = ctx;
      const { float, vec2, vec3, vec4, sin, cos, abs, mix, max, dot, smoothstep, length, positionGeometry, instanceIndex, cameraPosition, cameraViewMatrix, cameraProjectionMatrix, uniform, varying } = S;
      const B = BIRDS;
      const count = countOf(ctx, ...B.count);
      const amount = uniform(1);
      const seedU = uniform(seedNumber('birds', seed));
      const level = ctx.u.to?.weather ?? u;
      const id = float(instanceIndex);
      const h = (k) => lib.h11(id.add(seedU.mul(17.3)).add(k * 41.17 + 2.1));
      const t = u.time.add(seedU.mul(60));
      // a place in a ball, denser in its middle, that goes round
      const turn = h(1).mul(6.2832).add(t.mul(h(2).mul(0.12).add(0.2)));
      const flat = h(3).mul(2).sub(1);
      const reach = h(4).pow(0.6);
      const ring = float(1).sub(flat.mul(flat)).max(0).sqrt().mul(reach);
      const ball = vec3(cos(turn).mul(ring), flat.mul(reach), sin(turn).mul(ring));
      const b = ball.mul(vec3(...B.spread));
      // the folds that run through it
      const wide = level.mid.mul(0.5).add(0.8);
      const px = b.x.add(sin(b.z.mul(0.14).sub(t.mul(0.62))).mul(7).mul(wide));
      const fold = px.mul(0.13).add(t.mul(0.8));
      const py = b.y.add(sin(fold).mul(4.6).mul(wide)).add(sin(b.z.mul(0.21).add(t.mul(0.5))).mul(2));
      const p = vec3(px, py, b.z.add(sin(py.mul(0.32).add(t.mul(0.55))).mul(5)));
      const far = amount.oneMinus();
      const middle = vec3(sin(t.mul(0.13)).mul(B.swing[0]), sin(t.mul(0.19).add(1.3)).mul(B.swing[1]).add(B.up).add(far.mul(B.from[1])), cos(t.mul(0.11)).mul(B.swing[2]).sub(B.ahead).sub(far.mul(B.from[0])));
      const rel = middle.add(p);
      const here = smoothstep(0, 0.15, amount.sub(h(5).mul(0.85)));
      const g = positionGeometry;
      const size = h(6).mul(0.4).add(0.8).mul(B.wing).mul(here);
      // it banks with the fold it is in
      const lean = sin(fold).mul(0.75).add(h(7).sub(0.5).mul(0.5));
      const c = cos(lean); const s = sin(lean);
      const seat = cameraViewMatrix.mul(vec4(cameraPosition.add(rel), 1));
      const card = new T.MeshBasicNodeMaterial();
      card.vertexNode = cameraProjectionMatrix.mul(vec4(seat.xy.add(vec2(g.x.mul(c).sub(g.y.mul(s)), g.x.mul(s).add(g.y.mul(c))).mul(size)), seat.z, 1));
      const q = varying(g.xy, 'birdQ');
      const glide = smoothstep(-0.3, 0.5, sin(t.mul(0.6).add(id.mul(0.37))));
      const beat = varying(sin(t.mul(h(8).mul(2).add(8.5)).add(id.mul(1.7))).mul(glide), 'birdB');
      const off = varying(length(rel), 'birdD');
      {
        const x = abs(q.x);
        const y = x.mul(1.1).mul(beat.mul(0.6).add(0.3)).sub(x.mul(x).mul(0.5));
        const thick = x.oneMinus().mul(0.17).add(0.03);
        const body = smoothstep(0.2, 0.1, length(vec2(q.x, q.y.mul(0.55))));
        const shape = max(smoothstep(1, 0.6, abs(q.y.sub(y)).div(thick)).mul(smoothstep(1, 0.94, x)), body);
        const sky = ctx.env?.horC ?? u.colA;
        const light = dot(sky, vec3(0.3, 0.59, 0.11));
        const dark = u.colBase.mul(0.25).add(0.012);
        const pale = sky.mul(1.7).add(mix(u.colA, vec3(1), 0.4).mul(0.3));
        const col = mix(mix(pale, dark, smoothstep(0.1, 0.26, light)), sky, smoothstep(45, 190, off).mul(0.75));
        card.colorNode = vec4(lib.finish(col, u).mul(u.fade), shape.mul(0.92));
      }
      card.transparent = true;
      card.depthWrite = false;
      const flock = manyOf(T, new T.PlaneGeometry(2, 2), card, count);
      flock.name = 'birds';
      atmo.root.add(flock);
      parts = { flock, amount };
    },

    update(ctx, frame, k) {
      if (!parts) return;
      parts.amount.value = k;
      ctx.atmo.k = k;
    },

    dispose(ctx) {
      if (!parts) return;
      release(ctx.atmo, [parts.flock]);
      parts = null;
    },
  };
}
