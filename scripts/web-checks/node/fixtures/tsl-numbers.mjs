/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The shader language's words over plain numbers: a drawn land built with this kit gives its surface's own function (`place`) as one that a check can call,
// so what is proven is the shader's text and no copy of it. Only what a shape needs is here; everything a colour needs is a stand-in that does nothing.
//   `landOn(land, P)`   the land built for the plan `P`: what its `build` gives
//   `read(node)`        the numbers of a node

const V = new URL('../../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const { noise } = await import(`${V}proto/noise.js`);

const list = (x) => (x instanceof N ? x.v : typeof x === 'number' ? [x] : [0]);
const both = (a, b, f) => {
  const [p, q] = [list(a), list(b)];
  const n = Math.max(p.length, q.length);
  return new N(Array.from({ length: n }, (_, i) => f(p[p.length === 1 ? 0 : i], q[q.length === 1 ? 0 : i])));
};
const each = (a, f) => new N(list(a).map(f));
class N {
  constructor(v) { this.v = v; }
  add(b) { return both(this, b, (x, y) => x + y); }
  sub(b) { return both(this, b, (x, y) => x - y); }
  mul(b) { return both(this, b, (x, y) => x * y); }
  div(b) { return both(this, b, (x, y) => x / y); }
  mod(b) { return both(this, b, (x, y) => x - y * Math.floor(x / y)); }
  min(b) { return both(this, b, Math.min); }
  max(b) { return both(this, b, Math.max); }
  pow(b) { return both(this, b, (x, y) => x ** y); }
  negate() { return each(this, (x) => -x); }
  abs() { return each(this, Math.abs); }
  oneMinus() { return each(this, (x) => 1 - x); }
  fract() { return each(this, (x) => x - Math.floor(x)); }
  clamp(a, b) { return this.max(a).min(b); }
  greaterThan(b) { return both(this, b, (x, y) => +(x > y)); }
  lessThan(b) { return both(this, b, (x, y) => +(x < y)); }
  or(b) { return both(this, b, (x, y) => +(x > 0 || y > 0)); }
  and(b) { return both(this, b, (x, y) => +(x > 0 && y > 0)); }
  toVar() { return new N([...this.v]); }
  assign(b) { const q = list(b); this.v = this.v.map((_, i) => q[q.length === 1 ? 0 : i]); return this; }
  addAssign(b) { return this.assign(this.add(b)); }
  subAssign(b) { return this.assign(this.sub(b)); }
  mulAssign(b) { return this.assign(this.mul(b)); }
}
const AT = { x: 0, y: 1, z: 2, w: 3, r: 0, g: 1, b: 2 };
for (const name of ['x', 'y', 'z', 'w', 'xy', 'xz', 'yz', 'yw', 'zw', 'xyz', 'r', 'g', 'b', 'rgb']) {
  Object.defineProperty(N.prototype, name, { get() { return new N([...name].map((c) => this.v[AT[c]] ?? 0)); } });
}
/** What only a colour reads: whatever is asked of it is it again. */
const nothing = new Proxy(function nothing() {}, {
  get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : key === Symbol.iterator ? function* none() {} : key === 'then' ? undefined : nothing),
  set: () => true, apply: () => nothing, construct: () => nothing,
});
const uniform = (value) => new (class extends N {
  constructor() { super([]); this.value = value; }
  get v() { return typeof this.value === 'number' ? [this.value] : [this.value?.x ?? 0, this.value?.y ?? 0, this.value?.z ?? 0, this.value?.w ?? 0]; }
  set v(_) { /* a uniform's numbers are its value's */ }
})();
const vec = (n) => (...parts) => { const v = parts.flatMap(list); return new N(v.length === 1 ? Array(n).fill(v[0]) : v.slice(0, n)); };
const chain = (done) => ({
  ElseIf(on, f) { if (!done && list(on)[0] > 0) { f(); return chain(true); } return chain(done); },
  Else(f) { if (!done) f(); },
});
const smooth = (a, b, x) => both(both(x, a, (p, q) => p - q), both(b, a, (p, q) => p - q), (p, q) => { const t = Math.min(1, Math.max(0, p / q)); return t * t * (3 - 2 * t); });
const one = (f) => (x) => each(x, f);
export const words = {
  // (a function that takes a place is worked out; one that takes nothing is a pixel's or a normal's)
  Fn: (f) => (...args) => (args.length > 0 ? f(args) : nothing),
  If: (on, f) => { const yes = list(on)[0] > 0; if (yes) f(); return chain(yes); },
  float: (x) => new N([list(x)[0]]), vec2: vec(2), vec3: vec(3), vec4: vec(4),
  smoothstep: smooth,
  mix: (a, b, k) => both(a, both(both(b, a, (p, q) => p - q), k, (p, q) => p * q), (p, q) => p + q),
  select: (on, a, b) => (list(on)[0] > 0 ? new N(list(a)) : new N(list(b))),
  max: (...a) => a.reduce((p, q) => both(p, q, Math.max)), min: (...a) => a.reduce((p, q) => both(p, q, Math.min)),
  pow: (a, b) => both(a, b, (x, y) => x ** y), step: (a, b) => both(a, b, (x, y) => +(y >= x)), mod: (a, b) => both(a, b, (x, y) => x - y * Math.floor(x / y)),
  sin: one(Math.sin), cos: one(Math.cos), sqrt: one(Math.sqrt), exp: one(Math.exp), log: one(Math.log), floor: one(Math.floor), abs: one(Math.abs), sign: one(Math.sign),
  fract: one((x) => x - Math.floor(x)), saturate: one((x) => Math.min(1, Math.max(0, x))),
  dot: (a, b) => new N([both(a, b, (x, y) => x * y).v.reduce((p, q) => p + q, 0)]),
  length: (a) => new N([Math.hypot(...list(a))]), normalize: (a) => { const l = Math.hypot(...list(a)) || 1; return each(a, (x) => x / l); },
  uniform, uniformArray: (array) => ({ array, element: (i) => uniform(array[i]) }), varying: (x) => x,
  positionGeometry: new N([0, 0, 0]), instanceIndex: new N([0]), cameraPosition: new N([0, 0, 0]),
};
const soft = (known) => new Proxy(known, { get: (o, key) => (key in o ? o[key] : nothing) });

export const read = (node) => list(node);

export function landOn(land, P) {
  class Vector4 { constructor(x, y, z, w) { this.set(x, y, z, w); } set(x, y, z, w) { Object.assign(this, { x, y, z, w }); return this; } }
  const kit = soft({
    S: soft(words), T: soft({ Vector4 }), sst: smooth, exact: (p) => { const [x, y] = list(p); return new N([noise(x, y), 0, 0]); }, line: () => new N([0]),
    rows: () => [], rowZ: (v) => new N(list(v)), U: soft({ seed: new N([P.off]), swing: new N([1]) }),
  });
  return land.build(kit, P);
}
