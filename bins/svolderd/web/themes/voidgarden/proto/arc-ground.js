/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The light the song's own additions (../layers/arc.js) throw on a place, whatever the place is made of: the post composite (../tsl/shafts.js) knows how far away each pixel is,
// so it knows where in the world it lies, and lights it there. One text for the open worlds, the drawn lands and the rooms, and nothing of theirs has to know of it.
//
//   WAVES, LAMPS, FEET    how many waves run at once, how many lamps shine, how many feet throw a shade
//   createGround(S, T)    `{ uniforms, add(out, uv, distance) }`; everything is a plain uniform, the composite has no buffer to spare
//     arcOn      1 while anything of it shines
//     arcEye, arcX, arcY, arcZ     the camera: its place, the way to the picture's upper left corner (Z), and from there over its whole width (X) and height (Y), for one unit of distance
//     arcThin    how fast the light is lost with the distance, per unit
//     arcFrom    where the waves start (xyz), and w how they run: 0 outward in rings, 1 along the way toward the eye, 2 outward from tile to tile
//     arcRun     how far the front of each wave has come (one component a wave), arcWaveK how bright each is, arcWaveHow one over how long their wake is and one over how wide the pattern in it;
//                arcWaveC[i] the light of a wave
//     arcDots    the field of lights: its cell, how much of it is alight, how bright it was hit, how much is seen at rest; arcSeed the number of the hit; arcDotA, arcDotB its two lights
//     arcLampX, arcLampY, arcLampZ, arcLampR   the lamps, one component each: their places and one over the square of how far they shine; arcLampC[0..2] their red, green and blue (all are worked out at once)
//     arcPx      how large a pixel is there, for one unit of distance
//     setLamp(un, i, at, reach, r, g, b), noLamps(un)   what writes one, and puts all of them out
//     arcFoot[i] where something stands on the ground, and one over the square of how wide it is there: it is darker round it; arcFeet between
//                which heights they stand, with the shade over and under them
//   All of it is sums and products as far as it goes: it runs for every pixel of the picture, and a small card has six hundred steps for each in two milliseconds.

import { sstOf } from '../tsl/lib.js';

export const WAVES = 3;
export const LAMPS = 4;
export const FEET = 8;
/** The distance from which on a pixel is sky, and the light needs none of it. */
const SKY = 330;

export function createGround(S, T) {
  const { float, vec2, vec3, vec4, uniform, dot, length, exp, max, min, abs, floor, fract, If } = S;
  const sst = sstOf(S);
  const v3 = () => uniform(new T.Vector3());
  const v4 = () => uniform(new T.Vector4());
  const list = (n, make) => Array.from({ length: n }, make);
  const own = {
    arcOn: uniform(0), arcPx: uniform(0.002), arcEye: v3(), arcX: v3(), arcY: v3(), arcZ: v3(), arcThin: uniform(0.012), arcFrom: v4(), arcDots: v4(), arcSeed: uniform(0), arcDotA: v3(), arcDotB: v3(), arcFeet: uniform(new T.Vector2(1, 0)),
    arcRun: v3(), arcWaveK: v3(), arcWaveHow: v4(), arcLampX: v4(), arcLampY: v4(), arcLampZ: v4(), arcLampR: v4(),
  };
  const lists = { arcWaveC: list(WAVES, v3), arcLampC: list(3, v4), arcFoot: list(FEET, v4) };
  const h21 = (p) => { const q = fract(vec3(p.x, p.y, p.x).mul(vec3(0.1031, 0.103, 0.0973))).toVar(); q.addAssign(dot(q, q.yzx.add(33.33))); return fract(q.x.add(q.y).mul(q.z)); };

  function add(out, uv, distance) {
    If(own.arcOn.greaterThan(0), () => {
      const z = distance().toVar();
      const P = own.arcEye.add(own.arcX.mul(uv.x).add(own.arcY.mul(uv.y)).add(own.arcZ).mul(z)).toVar();
      If(z.lessThan(SKY), () => {
        const px = z.mul(own.arcPx).toVar();
        const far = exp(z.mul(own.arcThin).negate()).toVar();
        // the shade round what stands there
        If(P.y.greaterThan(own.arcFeet.x).and(P.y.lessThan(own.arcFeet.y)).and(z.lessThan(130)), () => {
          const least = float(9).toVar();
          for (const f of lists.arcFoot) { const to = P.sub(f.xyz).toVar(); least.assign(min(least, dot(to, to).mul(f.w))); }
          If(least.lessThan(5), () => { out.mulAssign(float(1).sub(exp(least.mul(-1.1)).mul(0.72).mul(far))); });
        });
        const alb = min(out.mul(1.6), 0.75).add(0.09).toVar();
        const sum = vec3(0).toVar(); // the light that falls there
        const wide = float(1).sub(z.div(120)).toVar();

        // the waves, all of them at once
        If(own.arcWaveK.x.add(own.arcWaveK.y).add(own.arcWaveK.z).greaterThan(0.002), () => {
          const to = P.sub(own.arcFrom.xyz).toVar();
          const way = S.select(own.arcFrom.w.greaterThan(0.5), to.z, length(to.xz)).toVar();
          const lines = own.arcWaveHow.y;
          // the pattern the wake shows: lines that follow the front, or the tiles it has turned
          const pattern = float(0).toVar();
          If(own.arcFrom.w.greaterThan(1.5), () => {
            const cell = float(5);
            const row = floor(P.z.div(cell.mul(0.866))).toVar();
            const q = vec2(P.x.div(cell).add(row.mod(2).mul(0.5)), P.z.div(cell.mul(0.866))).toVar();
            const id = floor(q).toVar();
            const inTile = min(fract(q.x), fract(q.x).oneMinus()).min(min(fract(q.y), fract(q.y).oneMinus()).mul(0.866)).mul(cell);
            const middle = vec2(id.x.add(0.5).sub(row.mod(2).mul(0.5)).mul(cell), id.y.add(0.5).mul(cell).mul(0.866));
            const chance = h21(id).toVar();
            way.assign(length(middle.sub(own.arcFrom.xz)).add(chance.mul(3)));
            pattern.assign(sst(0.1, float(0.22).add(px), inTile).mul(chance.mul(0.9).add(0.35)));
          }).Else(() => {
            const small = px.mul(lines).toVar();
            const line = S.saturate(abs(fract(way.mul(lines)).sub(0.5)).sub(0.385).div(small.min(0.25).add(0.05)).add(0.5));
            pattern.assign(S.mix(float(0.35), line, S.saturate(float(1.4).sub(small.mul(4)))));
          });
          const back = max(own.arcRun.sub(way), 0).toVar(); // how far behind each front this place lies: before it there is nothing
          const fade = (x) => { const k = S.saturate(float(1).sub(back.mul(x))).toVar(); return k.mul(k); };
          const lit = fade(0.42).mul(1.15).add(fade(own.arcWaveHow.x).mul(pattern)).mul(S.saturate(back.div(px.mul(2.2).add(0.18)))).mul(own.arcWaveK).toVar();
          sum.addAssign(lists.arcWaveC[0].mul(lit.x).add(lists.arcWaveC[1].mul(lit.y)).add(lists.arcWaveC[2].mul(lit.z)));
        });

        // the field of lights: one hangs in every cell of the air, and shows where a surface passes it
        If(own.arcDots.y.greaterThan(0.002).and(wide.greaterThan(0)), () => {
          const size = own.arcDots.x;
          const g = P.div(size).toVar();
          const cellOf = floor(g).toVar();
          const own1 = fract(S.sin(dot(cellOf, vec3(12.9898, 78.233, 37.719)).mod(6.2831853)).mul(4375.85)).toVar(); // (one number for a light, everything of its own out of it)
          const lit = S.saturate(own.arcDots.y.sub(fract(own1.mul(53.7).add(own.arcSeed.mul(0.618)))).mul(12));
          const power = lit.mul(own.arcDots.z).add(own.arcDots.w.mul(S.step(fract(own1.mul(91.3)), 0.68))).toVar();
          const to = fract(g).sub(0.5).sub(vec3(own1, fract(own1.mul(7.31)), fract(own1.mul(13.7))).sub(0.5).mul(0.4)).mul(size).toVar();
          const d2 = dot(to, to).toVar();
          const reach = size.mul(size).mul(0.12);
          If(power.greaterThan(0.004).and(d2.lessThan(reach)), () => {
            const r = max(px.mul(1.6), 0.21).toVar();
            const core = S.saturate(float(1.15).sub(d2.div(r.mul(r)))).toVar();
            const halo = float(1).sub(d2.div(reach)).toVar();
            const point = core.mul(core).mul(min(float(0.25).div(r), 1)).mul(1.7).add(halo.mul(halo).mul(halo).mul(0.34));
            const light = S.select(own1.greaterThan(0.6), own.arcDotB, own.arcDotA).mul(point.mul(power).mul(S.saturate(wide.mul(1.6))).mul(S.saturate(z.sub(1.2).mul(0.36)))).toVar();
            sum.addAssign(light.mul(1.6));
            out.addAssign(light.mul(far).mul(0.45)); // (they are lights themselves: a dark ground does not swallow them)
          });
        });

        // the lamps (no slope is known here: the picture may be read bent, and what two pixels tell of a surface is then wrong)
        const [dx, dy, dz] = [own.arcLampX.sub(P.x).toVar(), own.arcLampY.sub(P.y).toVar(), own.arcLampZ.sub(P.z).toVar()];
        const end = S.saturate(vec4(1).sub(dx.mul(dx).add(dy.mul(dy)).add(dz.mul(dz)).mul(own.arcLampR))).toVar();
        end.mulAssign(end);
        end.mulAssign(end);
        sum.addAssign(vec3(dot(end, lists.arcLampC[0]), dot(end, lists.arcLampC[1]), dot(end, lists.arcLampC[2])));
        out.addAssign(sum.mul(alb.mul(1.7).add(0.1)).mul(far));
      });
    });
  }
  return { uniforms: { ...own, ...lists }, add };
}

const AXES = ['arcLampX', 'arcLampY', 'arcLampZ'];
export function setLamp(un, i, at, reach, r, g, b) {
  AXES.forEach((k, j) => un[k].value.setComponent(i, j === 0 ? at.x : j === 1 ? at.y : at.z));
  un.arcLampR.value.setComponent(i, 1 / (reach * reach * 7));
  un.arcLampC[0].value.setComponent(i, r * 0.33);
  un.arcLampC[1].value.setComponent(i, g * 0.33);
  un.arcLampC[2].value.setComponent(i, b * 0.33);
}
export function noLamps(un) { un.arcLampR.value.set(1, 1, 1, 1); for (const c of un.arcLampC) c.value.set(0, 0, 0, 0); }
