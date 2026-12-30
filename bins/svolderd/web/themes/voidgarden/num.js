/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The small sums every part of the theme does on plain numbers. It imports nothing, so any module may take them from here. (The same on a shader's numbers:
// tsl/lib.js.)
//
//   clamp(v, a, b)     `v` held between `a` and `b` (0 and 1)
//   lerp(a, b, t)      from `a` at 0 to `b` at 1, and on beyond them
//   smooth(x)          0 to 1, slow at both ends, and still outside; `ease(x)` the same for an `x` that is between them already
//   sst(a, b, x)       that from `a` to `b`, whichever is the larger
//   mod(a, n)          the rest of `a` by `n`, never negative; `frac(x)` what stands behind the point
//   springOver(hz, z, dt, out, at)   a spring of `hz` turns a second, damped by `z`, over any `dt`: `out[at ...]` the four numbers that make its place and
//                      speed after `dt` (`x * out[0] + v * out[1]`, `x * out[2] + v * out[3]`) out of the ones before
//   strideOf(length, x)   how far to step (`x` 0 to 1 picks it) so that a walk round a list of `length` meets all of it before any comes again
//   near(dt, rate)     how much of the way to its aim a thing goes in `dt` seconds, `rate` e-folds a second: the same at any frame rate

export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const ease = (x) => x * x * (3 - 2 * x);
export const smooth = (x) => ease(clamp(x));
export const sst = (a, b, x) => smooth((x - a) / (b - a));
export const mod = (a, n) => ((a % n) + n) % n;
export const frac = (x) => x - Math.floor(x);
export const near = (dt, rate) => 1 - Math.exp(-dt * rate);

/** What a spring of `hz` turns a second, damped by `z` (under 1), makes in `dt` seconds of a distance `x` from its goal and a speed `v`, as four numbers
 * from `at` on in `out`: the distance is then `x * out[at] + v * out[at + 1]`, the speed `x * out[at + 2] + v * out[at + 3]`. Its own solution, so any
 * step holds. */
export function springOver(hz, z, dt, out, at = 0) {
  const w = hz * Math.PI * 2;
  const wd = w * Math.sqrt(Math.max(1e-4, 1 - z * z));
  const e = Math.exp(-z * w * dt);
  const c = Math.cos(wd * dt);
  const s = Math.sin(wd * dt);
  out[at] = e * (c + (z * w / wd) * s);
  out[at + 1] = (e * s) / wd;
  out[at + 2] = (-e * s * w * w) / wd;
  out[at + 3] = e * (c - (z * w / wd) * s);
  return out;
}

function gcd(a, b) { return b === 0 ? a : gcd(b, a % b); }

export function strideOf(length, x) {
  let step = 1 + Math.floor(x * (length - 1));
  while (gcd(step, length) !== 1) step = (step % length) + 1;
  return step;
}
