/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The great lute's three forms (kind-instrument.js puts a visit's two together): the music that brings each, the sizes the song sets, and what all of
// them are drawn with. Each has a file of its own but the first:
//   lute    inside the bowl of a lute, under its strings and hammers (kind-instrument.js)
//   viol    the rooms inside a row of cellos: the day through the f-holes, sand in figures on the floor (./lute-viol.js)
//   wires   strings as cables over a gulf, bridges with a round gate (./lute-wires.js)
//
//   FORMS, sizesOf(mood)     the forms (./forms.js), and what the music sets of their sizes when a visit is made
//   luteTools(kit, lute)     `{ stage, cellOf, ownOf, struck, view, wood, lay, noise }`: the lute's table as the shaders read it, and wood

import {
  COLS, HAMMER, ROW, ROWS,
} from './lute-play.js';
import { geometryOf } from '../shapes.js';
import { sized } from './forms.js';

export const FORMS = Object.freeze({
  lute: Object.freeze({ by: Object.freeze({ dense: 0.8, loud: 0.75, tune: 0.4 }) }),
  viol: Object.freeze({ by: Object.freeze({ hum: 0.85, tune: 0.45, tempo: 0.25 }) }),
  wires: Object.freeze({ by: Object.freeze({ dense: 0.2, loud: 0.2, tune: 0.55 }) }),
});

/** How fast the light of a stroke runs along a string and its threads, units a second. */
export const RUN = 190;

/** What is little and what is much of each size, and the measure that sets it. */
export const SIZES = Object.freeze({
  /** The cellos: how wide the rooms are and how high the belly is arched over them. */
  violWide: Object.freeze([0.94, 1.12, 'bass']),
  violArch: Object.freeze([2.4, 5.2, 'loud']),
  /** The bridges: how far they stand apart, in rows of the lute's table, and how thick the cables are. */
  wiresApart: Object.freeze([4, 3, 'dense']),
  wiresThick: Object.freeze([0.26, 0.42, 'bass']),
});
export const sizesOf = (mood) => sized(SIZES, mood);

export function luteTools(kit, lute) {
  const { T, S, U, sst } = kit;
  const {
    Fn, float, vec2, vec3, vec4, max, dot, exp, floor, sin, pow, mix, mod, clamp,
  } = S;
  const played = new T.DataTexture(lute.table, COLS, ROWS + 1, T.RGBAFormat, T.FloatType);
  played.minFilter = T.NearestFilter;
  played.magFilter = T.NearestFilter;
  played.needsUpdate = true;
  // `on` how much of it is played; `day` the light before and behind the front that runs down the hall, and how far it is; `flip` the threads' colours
  const stage = { on: S.uniform(0), day: S.uniform(new T.Vector3(1, 1, 1e4)), flip: S.uniform(0) };
  const dayAt = (z) => mix(stage.day.x, stage.day.y, sst(-14, 14, stage.day.z.sub(max(U.cam.z.sub(z), 0))));
  const cellOf = (col, row) => S.textureLoad(played, S.ivec2(S.int(float(col).add(0.5)), S.int(row.add(0.5))));
  /** The column's own: how brightly and how widely it sounds by itself, and where a slow swing has it. */
  const ownOf = (col) => cellOf(col, float(ROWS));
  /** The light and the swing the strokes give the column `col` at `z`: each runs from its hammers both ways along it. */
  const struck = Fn(([col, z]) => {
    const r = z.div(ROW).toVar();
    const i = floor(r).toVar();
    const f = r.sub(i).toVar();
    const a = cellOf(col, mod(i, ROWS)).toVar();
    const b = cellOf(col, mod(i.add(1), ROWS)).toVar();
    const w = vec4(a.yw, b.yw).toVar();
    const far = vec4(f, f, f.oneMinus(), f.oneMinus()).toVar();
    const t = vec4(a.xz, b.xz).sub(far.mul(ROW / RUN)).toVar();
    const there = S.smoothstep(vec4(0), vec4(0.04), t).mul(w).toVar();
    // the head runs on; what it lights on its own side of the next row stays for a moment, so that one can read which ones were struck
    const stay = exp(t.mul(t).mul(-14)).mul(S.smoothstep(vec4(0.42), vec4(0.72), far).oneMinus());
    return vec2(dot(there, exp(t.mul(-9)).mul(0.8).add(stay.mul(0.6))), dot(there, exp(t.mul(-3.2))));
  });
  const view = (p) => kit.seen(p, 38, 7);
  /** Wood cut along `a` (units), `c` across it: `{ tone, slope }`. The streaks come from the relief texture, so they thin out far away. */
  const wood = (a, c, near) => {
    const w = kit.rel(vec2(c.mul(0.045), a.mul(0.0045))).toVar();
    const s = kit.rel(vec2(c.mul(0.34).add(w.x.mul(0.5)), a.mul(0.011))).toVar();
    const line = pow(sin(c.mul(8.5).add(w.x.mul(17))).mul(0.5).add(0.5), 3).mul(near);
    return { tone: w.x.mul(0.5).add(s.x.mul(0.5)).sub(line.mul(0.16)).toVar(), slope: s.y.mul(0.5).add(line.mul(0.12)) };
  };
  const lay = (tone, dark, pale) => mix(dark, pale, clamp(tone.mul(1.6).sub(0.28), 0, 1));
  const spruce = (tone) => lay(tone, vec3(0.34, 0.17, 0.07), vec3(0.86, 0.6, 0.33));
  return {
    played, stage, dayAt, cellOf, ownOf, struck, view, wood, lay, spruce, HAMMER,
    ahead: (z) => max(U.cam.z.sub(z), 0).div(75),
  };
}

/** A bar of the solid along the points `[x, y, wide, deep]` of a plane: `section` its outline as `[a, b, na, nb]`, `a` across it in the plane and `b` out of
 * it, both from -1 to 1. */
export function swept(T, points, section) {
  const position = []; const normal = []; const index = [];
  const n = points.length; const m = section.length;
  for (let i = 0; i < n; i++) {
    const a = points[Math.max(0, i - 1)]; const b = points[Math.min(n - 1, i + 1)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const [tx, ty] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    const [x, y, wide, deep] = points[i];
    // (where it grows thinner its sides lean forward)
    const lean = -(b[2] - a[2]) / l;
    for (let k = 0; k <= m; k++) {
      const [p, q, np, nq] = section[k % m];
      position.push(x - ty * p * wide, y + tx * p * wide, q * deep);
      const v = [-ty * np + tx * lean * Math.abs(np), tx * np + ty * lean * Math.abs(np), nq * (wide / Math.max(deep, 1e-3))];
      const len = Math.hypot(...v) || 1;
      normal.push(v[0] / len, v[1] / len, v[2] / len);
    }
  }
  for (let i = 0; i + 1 < n; i++) for (let k = 0; k < m; k++) { const a = i * (m + 1) + k; index.push(a, a + 1, a + m + 1, a + 1, a + m + 2, a + m + 1); }
  return geometryOf(T, { position, normal }, index);
}
/** An outline for `swept`: a box with round edges, `power` 2 an oval, more a box. */
export const outline = (n, power = 4) => Array.from({ length: n }, (_, k) => {
  const a = (k / n) * Math.PI * 2;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const e = 2 / power;
  const p = Math.sign(c) * Math.abs(c) ** e; const q = Math.sign(s) * Math.abs(s) ** e;
  const [np, nq] = [Math.sign(c) * Math.abs(c) ** (2 - e), Math.sign(s) * Math.abs(s) ** (2 - e)];
  const l = Math.hypot(np, nq) || 1;
  return [p, q, np / l, nq / l];
});
/** `n` points of the smooth curve through `knots` (each a row of numbers). */
export function curve(knots, n) {
  const at = (i) => knots[Math.min(knots.length - 1, Math.max(0, i))];
  return Array.from({ length: n + 1 }, (_, j) => {
    const f = (j / n) * (knots.length - 1);
    const i = Math.min(knots.length - 2, Math.floor(f));
    const t = f - i;
    return at(i).map((_v, k) => {
      const [a, b, c, d] = [at(i - 1)[k], at(i)[k], at(i + 1)[k], at(i + 2)[k]];
      return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
    });
  });
}
