/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The tunnel's row in the shader (../worlds/tunnel-row.js keeps the hits and writes them here): how lit the cell at a place is.
//
//   rowOf(ctx)   one set for a mount (keyed on its uniform block, which every world made ahead inherits): the hits' uniforms, and
//     place(z)              the place along the flight of the depth `z`: the same over a whole cell
//     round(ang)            the place round the wall of the angle `ang` (0 the floor, to pi the roof on either side)
//     lit(along, round, up) a vec2: how lit the cell is by the kicks and by the snares, each 0 to 1
//     at(z, ang, up, on)    the same for what stands at the depth `z` and the angle `ang` (`on`: so many cells later): what the wall and the bodies ask. While the
//                           pattern runs its rings and sectors light them (./pattern.js), and the waves rest: one source

import { ROW } from '../worlds/tunnel-row.js';
import { patternShare, placeRings, plays } from './pattern.js';

/** A shift that keeps a cell's own step from falling before it by a rounding (places). */
export const NUDGE = 1 / 4096;

const ROWS = new WeakMap();
export function rowOf(ctx) {
  const kept = ROWS.get(ctx.u);
  if (kept) return kept;
  const { S, T } = ctx;
  const { float, vec2, floor, fract, abs, sign, exp, step, min, mix, dot } = S;
  const four = (v = 0) => S.uniform(new T.Vector4(v, v, v, v));
  const R = { kickAge: four(99), kickAt: four(), kickAmp: four(), snareAge: four(99), snareAmp: four(), way: four() };
  R.place = (z) => fract(floor(z.div(-ROW.unit)).div(ROW.cells));
  R.round = (ang) => fract(ang.div(Math.PI * 2).add(1));
  R.lit = (along, round, up = float(0)) => {
    const late = float(up).mul(ROW.up);
    const share = fract(R.kickAt.negate().add(along).mul(sign(R.kickAmp)).add(R.way.x.mul(round).mul(0.5).add(NUDGE))).sub(NUDGE);
    const t = R.kickAge.sub(share.mul(ROW.beats)).sub(late);
    const kicks = dot(abs(R.kickAmp).mul(share.mul(-ROW.far).add(1)), step(-1e-4, t).mul(exp(t.mul(-ROW.fall))));
    const high = float(1).sub(abs(round.mul(2).sub(1)));
    const climb = mix(high, high.oneMinus(), R.way.y).mul(ROW.climb).add(step(0.5, fract(along.mul(ROW.cells * 0.5))).mul(ROW.odd)).add(late);
    const s = R.snareAge.sub(climb);
    const snares = dot(R.snareAmp, step(-1e-4, s).mul(exp(s.mul(-ROW.fall))));
    return min(vec2(kicks, snares), 1);
  };
  R.at = (z, ang, up = float(0), on = null) => {
    const along = on ? fract(R.place(z).add(on.div(ROW.cells))) : R.place(z);
    if (!plays('rows')) return R.lit(along, R.round(ang), up);
    const share = patternShare(ctx).on;
    return S.Fn(([deep, round, cell, high]) => {
      const out = vec2(0, 0).toVar();
      S.If(share.lessThan(1), () => { out.assign(R.lit(cell, R.round(round), high)); });
      S.If(share.greaterThan(0), () => { out.assign(mix(out, placeRings(ctx).lit(deep, round), share)); });
      return out;
    })(z, ang, along, up);
  };
  ROWS.set(ctx.u, R);
  return R;
}
