/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A small evaluator of a TSL node graph on numbers (the arithmetic nodes a vertex position is made of), so a case can read
// what a material's `positionNode` computes without a GPU and set it beside its JS twin. A node it does not know throws.
//
//   evaluate(node, leaves)   `leaves(node)` gives the value of a leaf (an attribute, a uniform) or undefined; a scalar is a
//                            number, a vector an array of numbers, a mat4 an array of 16 numbers (column major). A
//                            varying is asked first too (undefined: read what it carries), so a case can tell
//                            `positionLocal` (on an instanced mesh, the instance's place) from `positionGeometry`

const swiz = { x: 0, y: 1, z: 2, w: 3, r: 0, g: 1, b: 2, a: 3 };
const lanes = (a, b, f) => (Array.isArray(a) ? a.map((v, i) => f(v, Array.isArray(b) ? b[i] : b)) : Array.isArray(b) ? b.map((v) => f(a, v)) : f(a, b));
const times = (a, b) => {
  if (Array.isArray(a) && a.length === 16 && Array.isArray(b)) {
    const out = [0, 0, 0, 0];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) out[r] += a[c * 4 + r] * b[c];
    return out;
  }
  return lanes(a, b, (x, y) => x * y);
};
const OPS = {
  '+': (a, b) => lanes(a, b, (x, y) => x + y),
  '-': (a, b) => lanes(a, b, (x, y) => x - y),
  '*': times,
  '/': (a, b) => lanes(a, b, (x, y) => x / y),
  '>': (a, b) => a > b,
  '<': (a, b) => a < b,
  '>=': (a, b) => a >= b,
  '<=': (a, b) => a <= b,
};
const MATH = {
  sqrt: (a) => lanes(a, 0, Math.sqrt),
  abs: (a) => lanes(a, 0, Math.abs),
  length: (a) => (Array.isArray(a) ? Math.hypot(...a) : Math.abs(a)),
  max: (a, b) => lanes(a, b, Math.max),
  min: (a, b) => lanes(a, b, Math.min),
  smoothstep: (lo, hi, x) => {
    const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
    return t * t * (3 - 2 * t);
  },
};

export function evaluate(root, leaves) {
  const memo = new Map();
  const go = (node) => {
    if (memo.has(node)) return memo.get(node);
    const kind = node.constructor.name;
    let v;
    if (kind === 'OperatorNode') {
      if (!OPS[node.op]) throw new Error(`node-eval: operator ${node.op}`);
      v = OPS[node.op](go(node.aNode), go(node.bNode));
    } else if (kind === 'MathNode') {
      if (!MATH[node.method]) throw new Error(`node-eval: math ${node.method}`);
      v = MATH[node.method](...[node.aNode, node.bNode, node.cNode].filter(Boolean).map(go));
    } else if (kind === 'ConditionalNode') {
      v = go(node.condNode) ? go(node.ifNode) : go(node.elseNode);
    } else if (kind === 'SplitNode') {
      const a = go(node.node);
      const ix = [...node.components].map((c) => swiz[c]);
      v = ix.length === 1 ? a[ix[0]] : ix.map((i) => a[i]);
    } else if (kind === 'JoinNode') {
      v = node.nodes.flatMap((n) => go(n));
    } else if (kind === 'ConstNode') {
      v = node.value !== null && typeof node.value === 'object' ? ['x', 'y', 'z', 'w'].filter((c) => c in node.value).map((c) => node.value[c]) : node.value;
    } else if (kind === 'VaryingNode' || kind === 'SubBuildNode') {
      const own = leaves(node);
      v = own !== undefined ? own : go(node.node);
    } else {
      v = leaves(node);
      if (v === undefined) throw new Error(`node-eval: ${kind}`);
    }
    memo.set(node, v);
    return v;
  };
  return go(root);
}
