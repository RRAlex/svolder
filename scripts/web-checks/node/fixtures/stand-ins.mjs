/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Stand-ins for three.js and TSL where a check runs the theme's code with nothing drawn.
//
//   quiet()            answers everything: every property and call of it is another one, as a number it is 0
//   own(o)             `o`, and `quiet()` for whatever it lacks
//   Mesh, Group        the little a layer asks of them; `Node3` keeps its parent and can be walked
//   stageOf(sky)       `{ added, scene, Group }`: a scene that remembers what is `added` to it, its background's copy `sky`, and a group that can leave it
//   onNumbers()        `{ S, val }`: TSL's arithmetic on plain numbers, `val(x)` the number of a node
//   tubeWords(T, S)    `{ uniforms(), own }`: the frame's uniforms and a thing's own colours, as the tunnel's makers read them, for the real three.js

export const quiet = () => new Proxy(function standIn() {}, {
  get: (_, key) => (key === 'then' ? undefined : key === Symbol.toPrimitive ? () => 0 : quiet()),
  apply: () => quiet(),
  construct: () => quiet(),
});
export const own = (o) => new Proxy(o, { get: (t, k) => (k in t ? t[k] : quiet()[k]) });
export class Mesh { constructor() { this.visible = true; this.count = 0; } }
export class Group { constructor() { this.children = []; } add(o) { this.children.push(o); } }
export class Node3 {
  constructor() { this.children = []; this.parent = null; this.name = ''; }
  add(o) { o.parent?.remove(o); o.parent = this; this.children.push(o); }
  remove(o) { this.children = this.children.filter((c) => c !== o); if (o.parent === this) o.parent = null; }
  traverse(f) { f(this); this.children.forEach((c) => c.traverse(f)); }
}
/** (a world's root is a group that knows its parent, the scene; what lies in it may be any stand-in) */
class Root {
  constructor() { this.children = []; this.parent = null; }
  add(o) { this.children.push(o); o.parent = this; }
  remove(o) { this.children = this.children.filter((c) => c !== o); }
  traverse(f) { f(this); for (const c of this.children) (c.traverse ? c.traverse(f) : f(c)); }
}
export function stageOf(sky) {
  const added = [];
  const scene = {
    background: { clone: () => ({ ...sky }), copy() {}, set() {} },
    add: (o) => { added.push(o); if (o && typeof o === 'object') o.parent = scene; },
    remove: (o) => { const i = added.indexOf(o); if (i >= 0) added.splice(i, 1); },
  };
  return { added, scene, Group: Root };
}

const val = (x) => (x instanceof N ? x.v : x);
class N {
  constructor(v) { this.v = v; }
  add(o) { return new N(this.v + val(o)); }
  sub(o) { return new N(this.v - val(o)); }
  mul(o) { return new N(this.v * val(o)); }
  div(o) { return new N(this.v / val(o)); }
  oneMinus() { return new N(1 - this.v); }
  lessThan(o) { return this.v < val(o); }
}
export const onNumbers = () => ({
  val,
  S: {
    float: (x) => new N(val(x)),
    abs: (x) => new N(Math.abs(val(x))),
    floor: (x) => new N(Math.floor(val(x))),
    mod: (a, b) => new N(val(a) - val(b) * Math.floor(val(a) / val(b))),
    cos: (x) => new N(Math.cos(val(x))),
    sin: (x) => new N(Math.sin(val(x))),
    exp: (x) => new N(Math.exp(val(x))),
    fract: (x) => new N(val(x) - Math.floor(val(x))),
    max: (a, b) => new N(Math.max(val(a), val(b))),
    clamp: (x, a, b) => new N(Math.min(val(b), Math.max(val(a), val(x)))),
    select: (c, a, b) => (c ? a : b),
    mix: (a, b, k) => new N(val(a) + (val(b) - val(a)) * val(k)),
    step: (e, x) => new N(val(x) >= val(e) ? 1 : 0),
    pow: (a, b) => new N(Math.pow(val(a), val(b))),
    uniform: (v) => ({ value: v }),
  },
});

export function tubeWords(T, S) {
  const colour = (...c) => S.uniform(new T.Color(...c));
  return {
    uniforms: () => ({
      time: S.uniform(0), bass: S.uniform(0.5), mid: S.uniform(0.4), high: S.uniform(0.3), loud: S.uniform(0.5), fade: S.uniform(1), light: S.uniform(1),
      colA: colour(0.5, 0.9, 1), colB: colour(1, 0.5, 0.3), colAccent: colour(0.8, 0.9, 0.2),
      baseA: { getHexString: () => '7fe0ff' }, baseB: { getHexString: () => 'ff7a4d' },
    }),
    own: { main: colour('#a0c0e0'), second: colour('#7090b0'), accent: colour('#ffe0b0'), dark: colour('#101418') },
  };
}
