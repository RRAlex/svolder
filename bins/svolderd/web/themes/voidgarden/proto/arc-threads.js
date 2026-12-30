/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The long things of what the song puts on top (../layers/arc.js, ./arc-build.js): anything that runs through up to `POINTS` places, turned to the eye all along it. One mesh, one draw;
// each thread says itself what it is made of:
//
//   LINE    a line of light                    CLOTH   threads of light that hang from it
//   GAS     a glass tube, light flows in it    WATER   a jet of water                      SWARM   sparks that fly along it
//   THREADS, POINTS        how many there are, and through how many places one runs
//   createThreads(ctx, { PX, THICK, OPEN })    `PX`, `THICK`, `OPEN` as ./arc-pieces.js has them
//     `mesh`, `begin()`, `end()`, `count`
//     `thread(n, core, point, mode, step)`     one more of `n` + 1 places: `point(t, w)` fills `w` with x, y, z, its half width, its light, and how alight it is (1 for a line);
//                                              `core` how wide a line's bright middle is of the whole, `step` how many metres lie between two places of the others
//     `hang(drop, k)`      a cloth `drop` metres long under the thread before it, `k` as bright
//     `tables`             the places and lights as they lie there, for the checks

import { skySeen } from './arc-pieces.js';
import { sstOf } from '../tsl/lib.js';

export const THREADS = 80;
export const POINTS = 48;
export const LINE = 0;
export const CLOTH = 1;
export const GAS = 2;
export const WATER = 3;
export const SWARM = 4;

export function createThreads(ctx, { PX, THICK, OPEN }) {
  const { T, S, lib, u } = ctx;
  const {
    Fn, If, float, vec2, vec3, vec4, attribute, positionGeometry, varying, mix, max, min, abs, sin, sqrt, exp, pow, floor, fract, dot, cross, normalize, length, cameraPosition,
  } = S;
  const { env, nd2, fogCol } = ctx.shading;
  const sst = sstOf(S);
  const place = new Float32Array(POINTS * THREADS * 4);
  const light = new Float32Array(POINTS * THREADS * 4);
  const tex = [place, light].map((data) => { const t = new T.DataTexture(data, POINTS, THREADS, T.RGBAFormat, T.FloatType); t.needsUpdate = true; return t; });
  const strip = new T.BufferGeometry();
  const pos = [];
  const index = [];
  for (let i = 0; i < POINTS; i++) { pos.push(-1, i, 0, 1, i, 0); if (i) { const a = (i - 1) * 2; index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } }
  strip.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  strip.setIndex(index);
  strip.boundingSphere = new T.Sphere(new T.Vector3(), 1e6);
  const rows = new T.InstancedBufferAttribute(new Float32Array(THREADS * 4), 4); // its last point, its row, the core of a line or the step of the others, what it is
  rows.setUsage(T.DynamicDrawUsage);
  strip.setAttribute('aRow', rows);
  const row = attribute('aRow', 'vec4');
  const load = (k, i) => S.textureLoad(tex[k], S.ivec2(S.int(i.add(0.5)), S.int(row.y.add(0.5))));
  const material = new T.MeshBasicNodeMaterial();
  material.name = 'arc-threads';
  material.side = T.DoubleSide;
  material.transparent = true;
  material.premultipliedAlpha = true;
  material.depthWrite = false;
  material.forceSinglePass = true;
  const i = min(positionGeometry.y, row.x);
  const here = load(0, i);
  const cloth = row.w.greaterThan(0.5).and(row.w.lessThan(1.5));
  const half = max(here.w, length(here.xyz.sub(cameraPosition)).mul(PX).mul(1.6));
  const dir = normalize(load(0, min(i.add(1), row.x)).xyz.sub(load(0, max(i.sub(1), 0)).xyz).add(vec3(1e-5, 0, 0)));
  const spot = Fn(() => {
    const c = here.toVar();
    const V = normalize(c.xyz.sub(cameraPosition));
    const side = normalize(cross(dir, V).add(vec3(0, 1e-5, 0)));
    return S.select(cloth, c.xyz.add(vec3(0, positionGeometry.x.mul(-0.5).sub(0.5).mul(c.w), 0)), c.xyz.add(side.mul(positionGeometry.x).mul(half)));
  })();
  const tAt = varying(spot, 'arAt');
  const tQ = varying(vec4(positionGeometry.x, half, i, row.z), 'arQ');
  const tC = varying(load(1, i), 'arC');
  const tK = varying(vec4(dir, row.w), 'arK');
  const tR = varying(row.y, 'arR');
  material.positionNode = spot;

  const seen = skySeen(S, env, 60, 1.4);
  const h22 = (p) => { const q = fract(vec3(p.x, p.y, p.x).mul(vec3(0.1031, 0.103, 0.0973))).toVar(); q.addAssign(dot(q, q.yzx.add(33.33))); return fract(vec3(q.x.add(q.y).mul(q.z), q.x.add(q.z).mul(q.y), q.y.add(q.z).mul(q.x))); };
  material.colorNode = Fn(() => {
    const V = tAt.sub(cameraPosition).toVar();
    const dist = length(V).toVar();
    const vd = V.div(dist).toVar();
    const mode = tK.w;
    const veil = exp(dist.mul(THICK).negate()).mul(u.fade).mul(sst(0.8, 4, dist)).toVar();
    const x = tQ.x.toVar();
    const ax = abs(x).toVar();
    const soft = dist.mul(PX).div(tQ.y).toVar();
    const c = tC.xyz.toVar();
    const lum = dot(c, vec3(0.3, 0.55, 0.15)).toVar();
    const pale = c.mul(0.45).add(lum.mul(0.9)).toVar();
    const col = vec3(0).toVar();
    const alpha = float(0).toVar();
    const s = tQ.z.mul(tQ.w).toVar(); // metres along it
    const time = u.time;
    If(mode.lessThan(1.5), () => {
      // a line: nearly white in its core, its colour round it. A cloth: threads of light that fall from its upper edge
      const core = sst(tQ.w.add(soft), max(tQ.w.sub(soft), 0), ax).mul(min(tQ.w.div(soft), 1).mul(0.7).add(0.3)).toVar();
      const glow = exp(ax.mul(-4.5)).mul(0.34).add(exp(ax.mul(-1.7)).mul(0.1)).mul(sst(1, 0.55, ax)).toVar();
      const line = mix(c, pale, core.mul(0.75)).mul(core).mul(1.25).add(c.mul(glow));
      const down = x.mul(0.5).add(0.5).toVar();
      const fold = nd2(vec2(tQ.z.mul(0.55).add(time.mul(0.25)), down.mul(0.7).sub(time.mul(0.35)))).x;
      const fine = abs(fract(tQ.z.mul(1.5)).sub(0.5)).mul(2);
      const fall = exp(down.mul(-2.3)).mul(sst(1, 0.6, down)).mul(sst(0.2, 0.8, fold).mul(0.9).add(0.25)).mul(sst(0.2, 0.7, fine).mul(0.6).add(0.5)).mul(1.35).toVar();
      const hung = S.step(0.5, mode);
      col.assign(mix(line, c.mul(fall), hung));
      alpha.assign(S.saturate(mix(core.mul(0.9).add(glow.mul(0.6)), fall.mul(0.6), hung).mul(S.saturate(lum.mul(2.5)))));
    }).ElseIf(mode.lessThan(3.5), () => {
      // a round body: its surface turns away toward both edges
      const nz = sqrt(max(x.mul(x).oneMinus(), 0)).toVar();
      const d = normalize(tK.xyz).toVar();
      const side = normalize(cross(d, vd).add(vec3(0, 1e-5, 0))).toVar();
      const front = normalize(vd.sub(d.mul(dot(vd, d))).add(vec3(1e-5, 0, 0))).negate().toVar();
      const n = side.mul(x).add(front.mul(nz)).toVar();
      const lit = tC.w.toVar();
      If(mode.lessThan(2.5), () => {
        // glass: thick at its edges, the sky and the sun on it; in it threads of burning gas that wind and run
        const slow = nd2(vec2(s.mul(0.3).sub(time.mul(1.5)), tR.mul(3.7).add(x.mul(0.5)))).toVar();
        const fire = float(0).toVar();
        for (const [k, w, v, r] of [[0, 0.52, 2.3, 0.55], [1, 0.81, -1.6, 0.42], [2, 1.27, 3.4, 0.66]]) {
          const at = sin(s.mul(w).add(time.mul(v)).add(k * 2.1).add(tR.mul(1.7)).add(slow.x.mul(5))).mul(r);
          fire.addAssign(exp(abs(x.sub(at)).mul(-11).sub(soft)).mul(0.95 - k * 0.2));
        }
        const flow = sst(0.25, 0.8, nd2(vec2(s.mul(0.16).sub(time.mul(1.1)), tR.mul(5.1))).x).toVar();
        const burn = fire.mul(flow.mul(0.8).add(0.55)).toVar();
        const wall = sst(0.7, 0.96, ax).toVar();
        const fres = pow(nz.oneMinus(), 3).toVar();
        const fill = nz.mul(nz).mul(flow.mul(0.5).add(0.35)).toVar();
        const cover = sst(1, soft.mul(1.5).min(0.6).oneMinus(), ax).toVar();
        const mirror = seen(S.reflect(vd, n)).mul(fres.mul(0.75).add(0.05)).toVar();
        const spec = env.sunC.mul(env.sunI).mul(pow(max(dot(S.reflect(vd, n), env.sunDir), 0), 220)).mul(3);
        col.assign(c.mul(fill.mul(lit).mul(1.05)).add(mix(c, pale, S.saturate(burn.mul(lit).mul(1.2))).mul(burn).mul(lit.mul(1.9).add(0.05))).add(c.mul(wall).mul(lit.mul(0.55).add(0.05))).add(mirror).add(spec).mul(cover));
        alpha.assign(cover.mul(S.saturate(wall.mul(0.5).add(fill.mul(lit).mul(0.55)).add(burn.mul(lit).mul(0.6)).add(fres.mul(0.3)).add(0.13))));
      }).Else(() => {
        // water: threads of it run down its skin, its edges fray, and where they tear it is white
        const run = vec2(s.mul(0.32).sub(time.mul(2.6)), x.mul(2.6).add(tR.mul(4.3))).toVar();
        const a = nd2(run).toVar();
        const b = nd2(vec2(s.mul(0.55).sub(time.mul(4.2)), x.mul(5.6).add(a.x.mul(1.8)).add(tR.mul(9.1)))).toVar();
        const lim = a.x.mul(0.3).add(b.x.mul(0.2)).add(0.5).toVar();
        const cover = sst(lim, lim.sub(soft).sub(0.16), ax).toVar();
        n.assign(normalize(n.add(side.mul(a.z.mul(0.35).add(b.z.mul(0.4)))).add(d.mul(a.y.mul(0.3).add(b.y.mul(0.14))))));
        const nv = S.saturate(dot(n, vd).negate()).toVar();
        const fres = pow(nv.oneMinus(), 3).mul(0.85).add(0.05).toVar();
        const foam = sst(0.5, 0.95, b.x.mul(0.6).add(ax.div(lim).mul(0.42))).toVar();
        const back = S.reflect(vd, n).toVar();
        const spec = env.sunC.mul(env.sunI).mul(pow(max(dot(back, env.sunDir), 0), 70)).mul(2.6);
        const through = seen(S.refract(vd, n, 0.75)).mul(mix(vec3(0.55, 0.75, 0.8), c.div(max(lum, 0.05)).mul(0.5), 0.45)).toVar();
        const day = env.sunC.mul(env.sunI).mul(0.45).add(env.ambC).add(env.zenC.add(env.horC).mul(0.45)).toVar();
        const depth = nz.mul(nz).toVar();
        // (its light runs in the threads, not all over it)
        const vein = sst(0.4, 0.9, b.x).add(sst(0.45, 0.85, a.x).mul(0.45)).toVar();
        col.assign(through.mul(depth.mul(-0.4).add(0.62)).add(seen(back).mul(fres)).add(spec).add(day.mul(foam).mul(0.42)).add(mix(c, pale, vein.mul(0.6)).mul(lit).mul(vein.mul(1.25).add(depth.mul(0.22)).add(foam.mul(0.3)))).mul(cover));
        alpha.assign(cover.mul(S.saturate(foam.mul(0.35).add(fres.mul(0.4)).add(depth.mul(0.3)).add(0.32))));
      });
    }).Else(() => {
      // sparks: three layers of them, each with a speed of its own, thinner toward the edges
      const y = x.mul(tQ.y).toVar();
      const sum = float(0).toVar();
      const px = dist.mul(PX).toVar();
      for (const [k, cell, speed, r0] of [[0, 0.66, 2.6, 0.095], [1, 0.42, 4.3, 0.06], [2, 0.27, 6.4, 0.036]]) {
        const at = vec2(s.sub(time.mul(speed)), y.add(sin(s.mul(0.9 + k * 0.5).add(time.mul(1.3 + k))).mul(0.16))).div(vec2(cell * 1.9, cell)).toVar();
        const id = floor(at).toVar();
        const h = h22(id.add(vec2(tR.mul(13.7), k * 31.7))).toVar();
        const off = fract(at).sub(h.xy.mul(0.5).add(0.25)).mul(vec2(cell * 1.9, cell)).toVar();
        const r = max(px.mul(0.9), r0).toVar();
        const l = length(off.mul(vec2(0.42, 1))).toVar();
        const there = S.step(ax.mul(ax).mul(0.8).add(ax.mul(0.15)), h.z);
        const twinkle = sin(time.mul(h.x.mul(9).add(4)).add(h.y.mul(40))).mul(0.4).add(0.7);
        sum.addAssign(sst(r, r.mul(0.25), l).mul(float(r0).div(r).pow(1.3)).add(exp(l.mul(-13)).mul(0.16)).mul(there).mul(twinkle).mul(h.z.mul(0.9).add(0.35)));
      }
      const mist = nd2(vec2(s.mul(0.5).sub(time.mul(2)), x.mul(1.4).add(tR.mul(7.7)))).x.mul(exp(x.mul(x).mul(-5))).mul(sst(1, 0.7, ax)).toVar();
      const lit = tC.w;
      col.assign(mix(c, pale, S.saturate(sum.mul(0.7))).mul(sum).mul(lit.mul(3).add(0.8)).add(c.mul(mist).mul(lit.mul(0.6).add(0.06))));
      alpha.assign(S.saturate(sum.mul(0.7).add(mist.mul(lit).mul(0.25))));
    });
    // (in the open the air in front of a body has a light of its own)
    const air = alpha.mul(S.step(1.5, mode)).mul(S.step(mode, 3.5)).mul(exp(dist.mul(THICK).negate()).oneMinus()).toVar();
    const haze = mix(env.horC.mul(0.55), fogCol(vd, float(1)), OPEN);
    return vec4(lib.frost(col, u.frost).mul(veil).add(haze.mul(air).mul(u.fade)), alpha.mul(mix(veil, u.fade.mul(sst(0.8, 4, dist)), S.step(1.5, mode).mul(S.step(mode, 3.5)))));
  })();
  const mesh = new T.Mesh(strip, material);
  mesh.name = material.name;
  mesh.frustumCulled = false;
  mesh.renderOrder = 8;
  mesh.count = 0;

  const w = new Float64Array(8);
  const self = {
    mesh, count: 0, tables: [place, light],
    begin() { self.count = 0; },
    thread(n, core, point, mode = LINE, step = 1) {
      if (self.count >= THREADS) return;
      n = Math.min(n, POINTS - 1);
      for (let i = 0, at = self.count * POINTS * 4; i <= n; i++, at += 4) {
        w[7] = 1;
        point(i / n, w);
        place[at] = w[0]; place[at + 1] = w[1]; place[at + 2] = w[2]; place[at + 3] = w[3];
        light[at] = w[4]; light[at + 1] = w[5]; light[at + 2] = w[6]; light[at + 3] = w[7];
      }
      self.row(n, mode >= GAS ? step : core, mode);
    },
    row(n, core, mode) { const { array } = rows; const at = self.count * 4; array[at] = n; array[at + 1] = self.count; array[at + 2] = core; array[at + 3] = mode; self.count++; },
    hang(drop, k) {
      if (self.count >= THREADS || !self.count) return;
      const n = rows.array[(self.count - 1) * 4];
      for (let i = 0, to = self.count * POINTS * 4, from = to - POINTS * 4; i <= n; i++, to += 4, from += 4) {
        const e = k * light[from + 3];
        place[to] = place[from]; place[to + 1] = place[from + 1]; place[to + 2] = place[from + 2]; place[to + 3] = drop;
        light[to] = light[from] * e; light[to + 1] = light[from + 1] * e; light[to + 2] = light[from + 2] * e; light[to + 3] = 1;
      }
      self.row(n, 0.34, CLOTH);
    },
    end() { mesh.count = self.count; if (self.count) { tex[0].needsUpdate = true; tex[1].needsUpdate = true; rows.needsUpdate = true; } },
    dispose() { strip.dispose(); material.dispose(); for (const t of tex) t.dispose(); },
  };
  return self;
}
