/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The seam: what crosses the picture where one scene, or one set of colours, gives way to the next. It is no light laid over the
// picture but the picture itself, seen through a torn, moving edge as through poured glass: bent and pulled apart along the way it
// goes, in the colours of what was ahead of its middle and in the new ones behind, with thin threads of those colours running along
// it, small tongues torn off ahead and a short wake. Two things draw it (tsl/flash.js): the VJ's `sweep`, upright, from side to
// side, and the drop's colour front (wave.js), two level lines that leave the horizon.
//
//   SEAM                 the numbers
//   strideOf(p)          how far the sweep has come at the share `p` of its length: each beat throws it on
//   frontLevel(k)        the strength of the front's seam at the wave's progress `k` (null: 0)
//   apartOf(r)           how much the shapes of the front's two lines differ at the distance `r` from the horizon
//   leanOf(seed)         the sweep's lean, `{ lean, bow }`, for a hit's seed (0 to 1)
//   createFields(T)      what the glass reads instead of working it out in each pixel: `grain`, a noise that repeats, made once, and
//                        `edge`, the shape of a line at places along it, a row a line. `write(row, from, to, salt, time)` works a row out
//                        for the places `from` to `to` along the line (ROWS names the rows); `dispose()`
//   seamKit(parts)       `{ sweep, front }`, two functions that give `{ light, cover }` nodes: the light to add (already under its own
//                        cover) and how much of the picture under it is covered. `parts`: `S`, `read(uv)` (the finished picture, a
//                        vec3), `fields`, `time`, `res`; call them inside a `Fn`
//
// Places are in screen heights, y down as `screenUV` is; `d` is the distance ahead of the line, in the direction it goes in. The
// colours are the screen's own (encoded), as the picture is.
//
// It is drawn on top of a whole picture, so a pixel does little: it reads the line's shape and pays for the part it is in (before the
// edge, in the glass, behind).

import { clamp as clamp01, frac as fr, mod, smooth as ease } from '../num.js';

export const SEAM = Object.freeze({
  // half the width of the glass, in screen heights: the least, what the noise adds, and the share a beat adds
  half: Object.freeze([0.03, 0.055, 0.35]),
  // how far the edge wanders: slow and wide, middling, fine
  wander: Object.freeze([0.17, 0.085, 0.036]),
  bend: 0.055, // how far the glass moves the picture under it at the most
  split: 0.14, // the share by which red is moved more and blue less
  tint: 0.62, // how far the glass takes its colour
  // where the picture is pale (its least channel from here to there) the glass gives its colour up: in a white flash it would be all that is left
  pale: Object.freeze([0.62, 0.92]),
  light: 0.92, // the brightest a thread is, on a beat; between two it falls to six tenths of that
  reach: 0.32, // nothing is drawn farther from the line than this
  beats: 4,
});

export function strideOf(p) {
  const b = clamp01(p) * SEAM.beats;
  const i = Math.min(Math.floor(b), SEAM.beats - 1);
  const f = b - i;
  return (i + 0.4 * f + 0.6 * (1 - (1 - f) ** 3)) / SEAM.beats;
}

/** How far apart along the line the front's two halves take their shape, at the distance `r` from the horizon: none until neither is seen
 * there any more. */
const APART = Object.freeze([0.22, 0.6, 5]);
export const apartOf = (r) => ease((r - APART[0]) / (APART[1] - APART[0])) * APART[2];

export const frontLevel = (k) => (k === null || k === undefined ? 0 : Math.min(ease(k / 0.12), ease((1 - k) / 0.16)));

export const leanOf = (seed) => ({ lean: (fr(seed * 7.3) - 0.5) * 0.7, bow: (fr(seed * 13.7) - 0.5) * 0.36 });

/** The rows of `edge`: the sweep's line, the front's above the horizon and below it. */
export const ROWS = Object.freeze({ sweep: 0, above: 1, below: 2 });
const PLACES = 384;
const GRAIN = 128; // the grain's side; it repeats after CELLS of its cells
const CELLS = 32;

const hash = (x, y) => {
  let a = fr(x * 0.1031);
  let b = fr(y * 0.103);
  const k = a * (b + 33.33) + b * (a + 33.33) + a * (a + 33.33);
  a += k;
  b += k;
  return fr((a + b) * a);
};
/** Value noise on a plane, 0 to 1; it repeats after `turn` cells. */
function noise(x, y, turn = 4096) {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const f = x - i;
  const g = y - j;
  const u = ease(f);
  const v = ease(g);
  const i0 = mod(i, turn);
  const i1 = (i0 + 1) % turn;
  const j0 = mod(j, turn);
  const j1 = (j0 + 1) % turn;
  const top = hash(i0, j0) * (1 - u) + hash(i1, j0) * u;
  return top * (1 - v) + (hash(i0, j1) * (1 - u) + hash(i1, j1) * u) * v;
}

export function createFields(T) {
  const wrap = (texture, way) => {
    texture.wrapS = way;
    texture.wrapT = way;
    texture.minFilter = T.LinearFilter;
    texture.magFilter = T.LinearFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    return texture;
  };
  const dots = new Uint8Array(GRAIN * GRAIN * 4);
  for (let y = 0; y < GRAIN; y++) {
    for (let x = 0; x < GRAIN; x++) {
      const o = (y * GRAIN + x) * 4;
      const at = CELLS / GRAIN;
      dots[o] = 255 * noise(x * at, y * at, CELLS);
      dots[o + 1] = 255 * noise(x * at + 0.5, y * at + 11.5, CELLS);
      dots[o + 3] = 255;
    }
  }
  const grain = wrap(new T.DataTexture(dots, GRAIN, GRAIN, T.RGBAFormat, T.UnsignedByteType), T.RepeatWrapping);
  const shape = new Uint16Array(PLACES * 3 * 4);
  const edge = wrap(new T.DataTexture(shape, PLACES, 3, T.RGBAFormat, T.HalfFloatType), T.ClampToEdgeWrapping);
  const half = T.DataUtils.toHalfFloat;
  return {
    grain,
    edge,
    write(row, from, to, salt, time) {
      for (let i = 0; i < PLACES; i++) {
        const x = from + ((to - from) * (i + 0.5)) / PLACES;
        // slow and uneven along the line: waves that never meet again; over them two noises, middling and fine
        const one = Math.sin(x * 4.4 + time * 1.1 + salt);
        const two = Math.sin(x * 9.5 - time * 1.4 + salt * 1.7);
        const three = Math.sin(x * 17 + time * 2.3 + salt * 2.3);
        const four = Math.sin(x * 37 - time * 3.1 + salt * 0.7);
        const slow = one * 0.28 + two * 0.17 + three * 0.05;
        const mid = noise(x * 5.2 + 131 + salt, time * 0.9 + 7) - 0.5;
        const fine = noise(x * 19 + 107 + salt, time * 1.8 + 3) - 0.5;
        const o = (row * PLACES + i) * 4;
        shape[o] = half(slow * SEAM.wander[0] + mid * SEAM.wander[1] + fine * SEAM.wander[2]); // how far the edge is off the line
        shape[o + 1] = half((two * 0.26 - one * three * 0.2 + 0.5) * SEAM.half[1] + SEAM.half[0]); // half the glass's width
        shape[o + 2] = half(three * 0.27 + four * one * 0.23 + 0.5); // where the threads are and where they are not
        shape[o + 3] = half(slow * 1.2 + mid * 0.9 + fine * 0.4); // what leans the threads and the border of the colours
      }
      edge.needsUpdate = true;
    },
    dispose() {
      grain.dispose();
      edge.dispose();
    },
  };
}

export function seamKit({
  S, read, fields, time, res,
}) {
  const {
    vec2, vec3, float, mix, smoothstep, exp, abs, length, min, sign, screenUV, If, clamp,
  } = S;
  const aspect = res.x.div(res.y);
  const grain = (x, y) => S.texture(fields.grain, vec2(x, y).div(CELLS)).level(0);

  /** The glass at a place `d` ahead of the line and `along` it (`place`, 0 to 1, where that is in the row of `edge` at the height `row`),
   * going toward `way` (a unit vec2); `grow` its size, `beat` 1 at a beat and dying away. */
  function glass({
    d, along, place, row, way, grow, beat, old, fresh, level,
  }) {
    const light = vec3(0).toVar();
    const cover = float(0).toVar();
    const far = abs(d).div(grow).toVar();
    If(level.greaterThan(0.003).and(far.lessThan(SEAM.reach)), () => {
      const e = S.texture(fields.edge, vec2(place, row)).level(0).toVar();
      const gate = e.z;
      const lean = e.w;
      // the place across the glass: 1 its edge ahead, -1 the one behind
      const q = d.add(e.x.mul(grow)).div(e.y.mul(grow).mul(beat.mul(SEAM.half[2]).add(1))).toVar();
      const lit = beat.mul(0.4).add(0.6).mul(SEAM.light);
      const air = float(1).sub(smoothstep(SEAM.reach - 0.12, SEAM.reach, far)).mul(level).toVar();
      If(q.greaterThan(0.86), () => {
        // torn off ahead, in the colours that go, and the edge's own glow on the air
        // (each tongue narrows to a point the farther it is thrown, and leans as the edge does)
        const off = max0(q.sub(0.95)).toVar();
        const lick = grain(along.mul(17).add(off.mul(lean).mul(2)), d.mul(5).sub(time.mul(2.2))).x;
        const tongue = smoothstep(0, 0.42, lick.sub(0.46).sub(off.mul(0.1))).mul(smoothstep(0.98, 1.1, q)).mul(exp(off.mul(-0.95)));
        const glow = exp(off.mul(-1.5)).mul(gate.mul(0.6).add(0.5)).mul(lit).mul(0.26);
        light.assign(old.mul(tongue.mul(0.6).add(glow)).mul(smoothstep(0.86, 1.04, q)).mul(air));
      }).ElseIf(q.lessThan(-0.6), () => {
        // behind it, a breath of the new ones
        const wake = exp(min0(q.add(1)).mul(0.55)).mul(float(1).sub(smoothstep(-2.4, -0.6, q))).mul(gate).mul(0.18);
        light.assign(fresh.mul(wake).mul(air));
      });
      If(q.lessThan(1.04).and(q.greaterThan(-2.4)), () => {
        const inside = float(1).sub(smoothstep(0.86, 1.04, q)).mul(smoothstep(-2.4, -0.6, q));
        // the picture through it: thickest in the middle, so it is pulled in at one side and pushed out at the other
        const across = clamp(q, -1, 1).toVar();
        // poured glass: streaks along it, finer than the threads, are thicker and thinner in turn
        const streaks = grain(along.mul(3.2).add(lean.mul(2.5)), q.mul(4.6).add(lean.mul(2)).add(time.mul(0.35))).y.sub(0.5).toVar();
        const push = across.mul(float(1).sub(across.mul(across))).mul(2.6).mul(SEAM.bend).add(streaks.mul(0.045)).mul(grow);
        const bend = vec2(way.x.div(aspect), way.y).mul(push).toVar();
        const seen = vec3(
          read(screenUV.add(bend.mul(1 + SEAM.split))).x, read(screenUV.add(bend)).y, read(screenUV.add(bend.mul(1 - SEAM.split))).z,
        ).toVar();
        // what was ahead of the middle, what comes behind; the border between the two wanders too
        const c = mix(fresh, old, smoothstep(-0.45, 0.45, q.add(lean.mul(0.9)).add(streaks.mul(0.5)))).toVar();
        const tint = float(1).sub(smoothstep(SEAM.pale[0], SEAM.pale[1], min(min(seen.x, seen.y), seen.z))).mul(SEAM.tint);
        const glazed = seen.mul(mix(vec3(1), c, tint)).mul(streaks.mul(0.5).add(1.22)).add(c.mul(streaks.mul(0.1).add(0.07)));
        // the threads: one along the edge ahead, two that wander within; each comes and goes along its length
        const thread = (at, width) => { const x = q.sub(at).div(width).toVar(); return exp(x.mul(x).negate()); };
        const edge = thread(0.86, 0.1).mul(smoothstep(0.18, 0.8, gate).mul(0.85).add(0.15));
        const first = thread(lean.mul(1.5).add(streaks.mul(0.5)).add(0.1), 0.075).mul(smoothstep(0.35, 0.85, float(1).sub(gate))).mul(0.8);
        const second = thread(lean.mul(-1.3).sub(streaks.mul(0.4)).sub(0.35), 0.05).mul(smoothstep(0.4, 0.8, gate)).mul(0.6);
        const threads = mix(c, vec3(1), 0.2).mul(clamp(edge.add(first).add(second), 0, 1)).mul(lit);
        const pane = float(1).sub(float(1).sub(glazed).mul(float(1).sub(threads)));
        cover.assign(inside.mul(air));
        light.addAssign(clamp(pane, 0, 1).mul(cover));
      });
    });
    return { light, cover };
  }
  const min0 = (x) => clamp(x, -20, 0);
  const max0 = (x) => clamp(x, 0, 20);

  return {
    /** The upright line: `at` its place across the picture (0 to 1), `dir` 1 to the right and -1 to the left, `lean` and `bow` how far
     * it stands off the upright (screen heights sideways a screen height down). */
    sweep: ({
      at, dir, lean, bow, beat, old, fresh, level,
    }) => {
      const y = screenUV.y.sub(0.5);
      const line = y.mul(lean).add(y.mul(y).mul(bow));
      const d = screenUV.x.sub(at).mul(aspect).sub(line).mul(dir);
      return glass({
        d, along: y, place: screenUV.y, row: float((ROWS.sweep + 0.5) / 3), way: vec2(dir, dir.mul(lean).negate()), grow: float(1), beat, old, fresh, level,
      });
    },
    /** The two level lines: `horizon` the height they leave, `r` how far from it they are, `squeeze` how much they arch. */
    front: ({
      horizon, r, squeeze, beat, old, fresh, level,
    }) => {
      const y = screenUV.y.sub(horizon);
      const side = sign(y);
      const d = length(vec2(screenUV.x.sub(0.5).mul(squeeze), y)).sub(r);
      // (the two are one line as they leave the horizon, and go apart in shape as they go apart in place: `apartOf`)
      const along = screenUV.x.sub(0.5).mul(aspect).add(side.mul(smoothstep(APART[0], APART[1], r)).mul(APART[2]));
      return glass({
        d,
        along,
        place: screenUV.x,
        row: side.mul(0.5).add(ROWS.above + 1).div(3),
        way: vec2(0, side),
        grow: smoothstep(0, 0.55, r).mul(1.1).add(0.3),
        beat,
        old,
        fresh,
        level,
      });
    },
  };
}
