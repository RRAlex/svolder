/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The lens forms in TSL: the outline of layers/lens-forms.js (`outlineR`, written here with the same arithmetic) and the
// uniforms that carry the two ends of a morph and the kaleidoscope's axes for each lens slot.
//
//   createFormUniforms(T, S, slots)   `{ v }`: a list of vec4 uniform nodes, not a `uniformArray` (every array is a uniform buffer
//                                     of its own, and the fragment stage has 12 at most, which the lens chain uses): per slot,
//                                     from `i * 11`, five for the outline a form leaves, five for the one it reaches, and one
//                                     `(m, axes, fold, glass)`: the morph's mix, the kaleidoscope's axes and how far it is folded, and (slot 1,
//                                     while the cover lens sets `state.glass` `{ n, k, turn }` over a style that is not the
//                                     kaleidoscope) `GLASS_ON` plus the turn of the cover's
//                                     wedges in `glass`, with `axes` and `fold` then the cover's count and share
//   formReader(S, F, slot)            `(k) => node`: the `k`-th vec4 of a slot (`slot` a plain number, or a loop index node,
//                                     or none for slot 1)
//   writeForms(F, state, slots)       puts the director's slots (`state`: slot 1's, `slots`: the two after it) into them
//   outlineNode(S, a, at)             the radius node at the angle node `a`: `at(k)` the `k`-th vec4 of the outline
//   FORM_SHAPE_NUMBERS                the shapes the outline draws, by number (layers/lens.js SHAPES)

import { FORM_SHAPES } from '../layers/lens-forms.js';
import { SHAPES } from '../layers/lens.js';
import { wholeMod } from './lib.js';

export const FORM_SHAPE_NUMBERS = Object.freeze(FORM_SHAPES.map((name) => SHAPES.indexOf(name)));

/** The vec4 a slot takes in the array: 5 for each end of a morph and one for the mix, the axes and the fold. */
export const FORM_VEC4 = 5;
export const FORM_STRIDE = 2 * FORM_VEC4 + 1;

/** What the mix vec4's `w` carries while the cover's glass kaleidoscope folds the lens's picture (0 otherwise): this plus the turn. */
export const GLASS_ON = 10;

export function createFormUniforms(T, S, slots) {
  return {
    v: Array.from({ length: slots * FORM_STRIDE }, (_, i) => S.uniform(new T.Vector4(0, i % FORM_STRIDE === FORM_STRIDE - 1 ? 1 : 0, 1, 0))),
  };
}

function put(F, i, st) {
  const f = st.form;
  // slot 1 under the cover's glass kaleidoscope: its axes and fold are the cover's (count, share), and `w` is 10 plus the turn.
  // A kaleidoscope lens keeps its own: the glass pieces lie over it
  const g = i === 0 && st.name !== 'kaleidoscope' ? st.glass : undefined;
  if (g && g.k > 0) F.v[i * FORM_STRIDE + 2 * FORM_VEC4].value.set(f.on ? f.m : 0, g.n, g.k, GLASS_ON + g.turn);
  else F.v[i * FORM_STRIDE + 2 * FORM_VEC4].value.set(f.on ? f.m : 0, st.axes, st.fold, 0);
  if (!f.on) return;
  for (let k = 0; k < FORM_VEC4; k++) {
    F.v[i * FORM_STRIDE + k].value.set(f.a[4 * k], f.a[4 * k + 1], f.a[4 * k + 2], f.a[4 * k + 3]);
    F.v[i * FORM_STRIDE + FORM_VEC4 + k].value.set(f.b[4 * k], f.b[4 * k + 1], f.b[4 * k + 2], f.b[4 * k + 3]);
  }
}

export function formReader(S, F, slot) {
  const { select } = S;
  if (slot === null || typeof slot === 'number') {
    const i = slot ?? 0;
    return (k) => F.v[i * FORM_STRIDE + k];
  }
  return (k) => select(slot.equal(0), F.v[k], select(slot.equal(1), F.v[FORM_STRIDE + k], F.v[2 * FORM_STRIDE + k]));
}

export function writeForms(F, state, slots) {
  put(F, 0, state);
  for (let i = 0; i < slots.length; i++) put(F, i + 1, slots[i]);
}

export function outlineNode(S, a, at) {
  const {
    float, abs, cos, sin, fract, floor, max, mix, step, pow,
  } = S;
  const TAU = 6.28318530718;
  const v0 = at(0);
  const v1 = at(1);
  const v2 = at(2);
  const v3 = at(3);
  const v4 = at(4);
  const sym = step(0.5, v3.x);
  const as = mix(a, abs(a), sym);
  const lobe = pow(max(abs(cos(v0.x.mul(0.5).mul(as).add(v0.w))), 1e-4), v0.z);
  const tri = abs(fract(as.mul(v2.w).div(TAU)).sub(0.5)).mul(2);
  const noise = sin(as.mul(3).add(v2.y)).mul(0.5)
    .add(sin(as.mul(5).add(v2.y.mul(1.7))).mul(0.3))
    .add(sin(as.mul(8).add(v2.y.mul(2.9))).mul(0.2));
  // the hashed teeth: a radius drawn for the tooth the angle is in and the next, mixed (or joined by a straight line)
  const t = as.add(sym.oneMinus().mul(3.14159265359)).mul(v2.w).div(TAU);
  const ti = floor(t);
  const fr = t.sub(ti);
  const w = fr.add(v4.z.mul(fr.mul(fr).mul(fr.mul(-2).add(3)).sub(fr)));
  const hash = (p) => {
    const x = fract(p.mul(0.1031));
    const y = x.mul(x.add(33.33));
    return fract(y.mul(y.add(y)));
  };
  const h0 = hash(wholeMod(S, ti, v2.w).add(v4.y));
  const h1 = hash(wholeMod(S, ti.add(1), v2.w).add(v4.y));
  const q0 = h0.mul(h0);
  const q1 = h1.mul(h1);
  const lump = v4.x.mul(mix(q0, q1, w).sub(0.33));
  const vt0 = max(v1.w.add(v4.x.mul(q0.sub(0.33))), 0.15);
  const vt1 = max(v1.w.add(v4.x.mul(q1.sub(0.33))), 0.15);
  const dl = float(TAU).div(v2.w);
  const ph = fr.mul(dl);
  const poly = vt0.mul(vt1).mul(sin(dl)).div(max(vt0.mul(sin(dl.sub(ph))).add(vt1.mul(sin(ph))), 1e-3));
  const cone = max(abs(a).div(max(v3.z, 1e-3)).oneMinus(), 0);
  const r = v1.w.add(poly.sub(v1.w).mul(v4.w))
    .add(v3.w.mul(cone).mul(cone))
    .add(lump.mul(v4.w.oneMinus()))
    .add(v0.y.mul(lobe))
    .add(v1.y.mul(cos(v1.x.mul(as).add(v1.z))))
    .add(v2.x.mul(noise))
    .add(v2.z.mul(tri.sub(0.5)));
  return max(r, float(0.12));
}
