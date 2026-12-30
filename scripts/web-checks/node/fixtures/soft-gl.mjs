/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A small software renderer for three.js node materials in plain node: three's own GLSL builder writes a material's
// shaders, `compileGlsl` checks their types and turns them into JS on scalars, and `createSoftGl` draws meshes with
// them (perspective-correct, a depth buffer, instancing by `mesh.count` and instanced attributes, alpha and additive
// blending). For looking at a drawing and for reading what a vertex stage computes where no browser may run. It is
// not a GPU: numbers are doubles, there are no derivatives (`dFdx` throws) and a float texture is read texel by texel.
//
//   buildShaders(T, S, mesh, camera, scene, size, Builder, renderer)   -> three's builder after its build (`vertexShader`, `fragmentShader`); throws for
//                                                      what `plainSums` finds
//   plainSums(shader)                               -> the calls of `mix` and `smoothstep` in a program's text whose values are plain numbers alone. Firefox
//                                                      refuses the whole WebGPU program for one ("abstract types may only appear in constant expressions"),
//                                                      and what it draws is never seen: such a sum is worked out in JS, or written with + and *
//   compileGlsl(source, stage, bad)                 -> `{ make(uniforms, textures), ins, outs }`; a type error throws; `bad`
//                                                      counts at run time what GLSL leaves undefined (`pow`, `sqrt`, `log`
//                                                      of a negative, `smoothstep` with its edges reversed, `normalize` of 0, NaN)
//   createSoftGl({ T, S, width, height })           -> `{ draw(scene, camera), rgb, depth, bad, vertices(mesh, camera, scene) }`
//   savePng(path, width, height, rgb8)

import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

// what three asks a texture's image to be, absent in node
for (const name of ['ImageBitmap', 'HTMLImageElement', 'HTMLCanvasElement', 'OffscreenCanvas', 'VideoFrame']) globalThis[name] ??= class {};

const DIM = {
  float: 1, int: 1, uint: 1, bool: 1, vec2: 2, vec3: 3, vec4: 4, ivec2: 2, ivec3: 3, ivec4: 4, uvec2: 2, uvec3: 3, uvec4: 4,
  bvec2: 2, bvec3: 3, bvec4: 4, mat3: 9, mat4: 16,
};
const baseOf = (t) => (t[0] === 'm' || t === 'float' || t[0] === 'v' ? 'float' : t[0] === 'i' ? 'int' : t[0] === 'u' ? 'uint' : 'bool');
const vecOf = (base, n) => (n === 1 ? base : `${{ float: 'vec', int: 'ivec', uint: 'uvec', bool: 'bvec' }[base]}${n}`);
const SWIZ = { x: 0, y: 1, z: 2, w: 3, r: 0, g: 1, b: 2, a: 3 };
const TOKEN = /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|(0x[0-9a-fA-F]+u?|\d+\.\d*(?:e[-+]?\d+)?|\.\d+(?:e[-+]?\d+)?|\d+(?:e[-+]?\d+)?u?)|([A-Za-z_]\w*)|(<<=|>>=|\+\+|--|<<|>>|<=|>=|==|!=|&&|\|\||[-+*/%&|^]=|[-+*/%<>=!&|^~?:;,.(){}[\]])/gy;

function tokens(src) {
  const out = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < src.length) {
    const m = TOKEN.exec(src);
    if (!m) throw new Error(`glsl: cannot read "${src.slice(out.length, 40)}"`);
    if (m[1] !== undefined) out.push({ k: 'n', v: m[1] });
    else if (m[2] !== undefined) out.push({ k: 'i', v: m[2] });
    else if (m[3] !== undefined) out.push({ k: 'o', v: m[3] });
  }
  return out;
}

const PREC = {
  '||': 1, '&&': 3, '|': 4, '^': 5, '&': 6, '==': 7, '!=': 7, '<': 8, '>': 8, '<=': 8, '>=': 8, '<<': 9, '>>': 9, '+': 10, '-': 10, '*': 11, '/': 11, '%': 11,
};
const simple = (s) => /^(-?[\d.]+(e-?\d+)?|[A-Za-z_]\w*)$/.test(s);

export function compileGlsl(source, stage) {
  const src = source.replace(/^#version.*$/m, '').replace(/^precision [^;]*;/gm, '');
  const tk = tokens(src);
  let p = 0;
  let id = 0;
  let out = [];
  const scopes = [new Map()];
  const uniforms = [];
  const samplers = [];
  const ins = [];
  const outs = [];
  const functions = new Map();
  const fail = (m) => { throw new Error(`glsl ${stage}: ${m} near "${tk.slice(Math.max(0, p - 8), p + 8).map((t) => t.v).join(' ')}"`); };
  const peek = (v) => tk[p] && tk[p].v === v;
  const eat = (v) => { if (!peek(v)) fail(`expected ${v}`); p++; };
  const take = (v) => { if (peek(v)) { p++; return true; } return false; };
  const find = (name) => {
    for (let i = scopes.length - 1; i >= 0; i--) if (scopes[i].has(name)) return scopes[i].get(name);
    return fail(`unknown name ${name}`);
  };
  const tmp = (s) => {
    if (simple(s)) return s;
    const n = `t${id++}`;
    out.push(`const ${n} = ${s};`);
    return n;
  };
  const hold = (e) => ({ t: e.t, c: e.c.map(tmp) });
  const declare = (t, name, init, arr = 0, kind = 'let') => {
    const n = `${name}_${id++}`;
    if (arr) {
      out.push(`const ${n} = new Float64Array(${arr * DIM[t]});`);
      scopes[scopes.length - 1].set(name, { t, arr, n });
      return;
    }
    const c = Array.from({ length: DIM[t] }, (_, i) => `${n}_${i}`);
    out.push(`${kind} ${c.map((x, i) => `${x} = ${init ? init[i] : 0}`).join(', ')};`);
    scopes[scopes.length - 1].set(name, { t, c });
  };

  const arith = (op, base, a, b) => {
    if (base === 'float') return op === '%' ? fail('% on floats') : `(${a} ${op} ${b})`;
    if (base === 'int') {
      if (op === '*') return `Math.imul(${a}, ${b})`;
      return `((${a} ${op} ${b}) | 0)`;
    }
    if (base === 'uint') return op === '*' ? `(Math.imul(${a}, ${b}) >>> 0)` : `((${a} ${op} ${b}) >>> 0)`;
    return fail(`${op} on bools`);
  };
  const binary = (op, a0, b0) => {
    if (op === '&&' || op === '||') {
      if (a0.t !== 'bool' || b0.t !== 'bool') fail(`${op} on ${a0.t}, ${b0.t}`);
      return { t: 'bool', c: [`(${a0.c[0]} ${op} ${b0.c[0]})`] };
    }
    if (['<', '>', '<=', '>='].includes(op)) {
      if (a0.t !== b0.t || DIM[a0.t] !== 1) fail(`${op} on ${a0.t}, ${b0.t}`);
      return { t: 'bool', c: [`(${a0.c[0]} ${op} ${b0.c[0]})`] };
    }
    if (op === '==' || op === '!=') {
      if (a0.t !== b0.t) fail(`${op} on ${a0.t}, ${b0.t}`);
      const s = a0.c.map((x, i) => `(${x} === ${b0.c[i]})`).join(' && ');
      return { t: 'bool', c: [op === '==' ? `(${s})` : `!(${s})`] };
    }
    if (op === '<<' || op === '>>') {
      const base = baseOf(a0.t);
      return { t: a0.t, c: a0.c.map((x, i) => (base === 'uint' ? `((${x} ${op === '>>' ? '>>>' : op} ${b0.c[i] ?? b0.c[0]}) >>> 0)` : `(${x} ${op} ${b0.c[i] ?? b0.c[0]})`)) };
    }
    const base = baseOf(a0.t);
    if (base !== baseOf(b0.t)) fail(`${a0.t} ${op} ${b0.t}`);
    if (['&', '|', '^'].includes(op)) {
      if (base === 'float') fail(`${op} on floats`);
      return { t: a0.t, c: a0.c.map((x, i) => (base === 'uint' ? `((${x} ${op} ${b0.c[i]}) >>> 0)` : `(${x} ${op} ${b0.c[i]})`)) };
    }
    const ma = a0.t[0] === 'm';
    const mb = b0.t[0] === 'm';
    const a = hold(a0);
    const b = hold(b0);
    if (op === '*' && (ma || mb) && DIM[a.t] > 1 && DIM[b.t] > 1) {
      const n = ma ? (a.t === 'mat4' ? 4 : 3) : (b.t === 'mat4' ? 4 : 3);
      if (ma && mb) {
        const c = [];
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) c.push(`(${Array.from({ length: n }, (_, k) => `${a.c[k * n + i]} * ${b.c[j * n + k]}`).join(' + ')})`);
        return { t: a.t, c };
      }
      if (ma) {
        if (DIM[b.t] !== n) fail(`${a.t} * ${b.t}`);
        return { t: b.t, c: Array.from({ length: n }, (_, i) => `(${Array.from({ length: n }, (__, k) => `${a.c[k * n + i]} * ${b.c[k]}`).join(' + ')})`) };
      }
      return { t: a.t, c: Array.from({ length: n }, (_, i) => `(${Array.from({ length: n }, (__, k) => `${a.c[k]} * ${b.c[i * n + k]}`).join(' + ')})`) };
    }
    const na = DIM[a.t];
    const nb = DIM[b.t];
    if (na !== nb && na !== 1 && nb !== 1) fail(`${a.t} ${op} ${b.t}`);
    const n = Math.max(na, nb);
    return { t: na >= nb ? a.t : b.t, c: Array.from({ length: n }, (_, i) => arith(op, base, a.c[na === 1 ? 0 : i], b.c[nb === 1 ? 0 : i])) };
  };
  const convert = (e, base) => {
    const from = baseOf(e.t);
    if (from === base) return e.c;
    return e.c.map((x) => (base === 'float' ? `(+${x})` : base === 'int' ? `(${x} | 0)` : base === 'uint' ? `(${x} >>> 0)` : `(${x} != 0)`));
  };
  const construct = (t, args) => {
    const base = baseOf(t);
    const n = DIM[t];
    if (args.length === 1 && DIM[args[0].t] === 1) {
      const one = tmp(convert(args[0], base)[0]);
      if (t[0] === 'm') { const k = Math.sqrt(n); return { t, c: Array.from({ length: n }, (_, i) => (i % (k + 1) === 0 ? one : '0')) }; }
      return { t, c: Array(n).fill(one) };
    }
    if (args.length === 1 && args[0].t[0] === 'm' && t[0] === 'm') {
      const a = args[0].t === 'mat4' ? 4 : 3;
      const k = t === 'mat4' ? 4 : 3;
      const c = [];
      for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) c.push(i < a && j < a ? args[0].c[j * a + i] : i === j ? '1' : '0');
      return { t, c };
    }
    const c = args.flatMap((a) => convert(a, base));
    if (args.length === 1 ? c.length < n : c.length !== n) fail(`${t} of ${args.map((a) => a.t).join(', ')}`);
    return { t, c: c.slice(0, n) };
  };
  const map1 = (f) => (a) => ({ t: a.t, c: a.c.map((x) => f(x)) });
  const wide = (args) => {
    const n = Math.max(...args.map((a) => DIM[a.t]));
    for (const a of args) if (DIM[a.t] !== n && DIM[a.t] !== 1) fail(`sizes ${args.map((q) => q.t).join(', ')}`);
    const h = args.map(hold);
    return { n, at: (k, i) => h[k].c[h[k].c.length === 1 ? 0 : i], t: args.find((a) => DIM[a.t] === n).t };
  };
  const mapN = (f, allow = null) => (...args) => {
    if (!args.every((a) => baseOf(a.t) === baseOf(args[0].t))) fail(`types ${args.map((a) => a.t).join(', ')}`);
    if (allow && !allow(args.map((a) => DIM[a.t]))) fail(`no overload for ${args.map((a) => a.t).join(', ')}`);
    const w = wide(args);
    return { t: w.t, c: Array.from({ length: w.n }, (_, i) => f(...args.map((__, k) => w.at(k, i)))) };
  };
  // GLSL's own overloads: every argument of one size, or the trailing (leading for step and smoothstep) ones scalar
  const firstWide = (d) => d.every((x) => x === d[0]) || (d.slice(1).every((x) => x === 1));
  const lastWide = (d) => d.every((x) => x === d[d.length - 1]) || d.slice(0, -1).every((x) => x === 1);
  const mixWide = (d) => d[0] === d[1] && (d[2] === d[0] || d[2] === 1);
  const same = (d) => d.every((x) => x === d[0]);
  const dotOf = (a, b) => a.c.map((x, i) => `${x} * ${b.c[i]}`).join(' + ');
  const FN = {
    sin: map1((x) => `Math.sin(${x})`), cos: map1((x) => `Math.cos(${x})`), tan: map1((x) => `Math.tan(${x})`),
    asin: map1((x) => `Math.asin(${x})`), acos: map1((x) => `Math.acos(${x})`), exp: map1((x) => `Math.exp(${x})`), exp2: map1((x) => `Math.pow(2, ${x})`),
    log: map1((x) => `H.log(${x})`), log2: map1((x) => `(H.log(${x}) * 1.4426950408889634)`), sqrt: map1((x) => `H.sqrt(${x})`),
    inversesqrt: map1((x) => `(1 / H.sqrt(${x}))`), sign: map1((x) => `Math.sign(${x})`), floor: map1((x) => `Math.floor(${x})`), ceil: map1((x) => `Math.ceil(${x})`), round: map1((x) => `Math.round(${x})`),
    fract: map1((x) => `H.fract(${x})`), abs: map1((x) => `Math.abs(${x})`), tanh: map1((x) => `Math.tanh(${x})`),
    radians: map1((x) => `(${x} * 0.017453292519943295)`), degrees: map1((x) => `(${x} * 57.29577951308232)`),
    atan: (a, b) => (b ? mapN((y, x) => `Math.atan2(${y}, ${x})`, same)(a, b) : map1((x) => `Math.atan(${x})`)(a)),
    pow: mapN((a, b) => `H.pow(${a}, ${b})`, same), mod: mapN((a, b) => `H.mod(${a}, ${b})`, firstWide),
    min: mapN((a, b) => `Math.min(${a}, ${b})`, firstWide), max: mapN((a, b) => `Math.max(${a}, ${b})`, firstWide),
    clamp: mapN((x, a, b) => `Math.min(Math.max(${x}, ${a}), ${b})`, firstWide),
    mix: (a, b, k) => (baseOf(k.t) === 'bool' ? { t: a.t, c: a.c.map((x, i) => `(${k.c[i] ?? k.c[0]} ? ${b.c[i]} : ${x})`) } : mapN((x, y, t) => `(${x} + (${y} - ${x}) * ${t})`, mixWide)(a, b, k)),
    step: mapN((e, x) => `(${x} < ${e} ? 0 : 1)`, lastWide), smoothstep: mapN((a, b, x) => `H.smoothstep(${a}, ${b}, ${x})`, lastWide),
    length: (a0) => { const a = hold(a0); return { t: 'float', c: [`Math.sqrt(${dotOf(a, a)})`] }; },
    distance: (a, b) => FN.length(binary('-', a, b)),
    dot: (a0, b0) => { if (a0.t !== b0.t) fail(`dot of ${a0.t}, ${b0.t}`); return { t: 'float', c: [`(${dotOf(hold(a0), hold(b0))})`] }; },
    cross: (a0, b0) => { const a = hold(a0).c; const b = hold(b0).c; return { t: 'vec3', c: [`(${a[1]} * ${b[2]} - ${a[2]} * ${b[1]})`, `(${a[2]} * ${b[0]} - ${a[0]} * ${b[2]})`, `(${a[0]} * ${b[1]} - ${a[1]} * ${b[0]})`] }; },
    normalize: (a0) => { const a = hold(a0); const l = tmp(`H.inv(${dotOf(a, a)})`); return { t: a.t, c: a.c.map((x) => `(${x} * ${l})`) }; },
    reflect: (i0, n0) => { const i = hold(i0); const n = hold(n0); const d = tmp(`(2 * (${dotOf(i, n)}))`); return { t: i.t, c: i.c.map((x, k) => `(${x} - ${d} * ${n.c[k]})`) }; },
    refract: (i0, n0, e0) => {
      const i = hold(i0); const n = hold(n0); const e = tmp(e0.c[0]); const d = tmp(`(${dotOf(n, i)})`); const k = tmp(`(1 - ${e} * ${e} * (1 - ${d} * ${d}))`);
      const s = tmp(`(${e} * ${d} + Math.sqrt(Math.max(${k}, 0)))`);
      return { t: i.t, c: i.c.map((x, q) => `(${k} < 0 ? 0 : (${e} * ${x} - ${s} * ${n.c[q]}))`) };
    },
    texelFetch: (s, uv) => ({ t: 'vec4', c: [0, 1, 2, 3].map((k) => `H.texel(${s.s}, ${uv.c[0]}, ${uv.c[1]}, ${k})`) }),
    textureSize: (s) => ({ t: 'ivec2', c: [`${s.s}.w`, `${s.s}.h`] }),
    texture: (s, uv) => ({ t: 'vec4', c: [0, 1, 2, 3].map((k) => `H.tex(${s.s}, ${uv.c[0]}, ${uv.c[1]}, ${k})`) }),
    all: (a) => ({ t: 'bool', c: [`(${a.c.join(' && ')})`] }), any: (a) => ({ t: 'bool', c: [`(${a.c.join(' || ')})`] }),
    not: map1((x) => `(!${x})`),
    transpose: (a) => { const n = a.t === 'mat4' ? 4 : 3; return { t: a.t, c: a.c.map((_, i) => a.c[(i % n) * n + Math.floor(i / n)]) }; },
  };
  FN.textureLod = FN.texture;
  for (const [n, op] of [['lessThan', '<'], ['greaterThan', '>'], ['lessThanEqual', '<='], ['greaterThanEqual', '>='], ['equal', '==='], ['notEqual', '!==']]) {
    FN[n] = (a, b) => ({ t: vecOf('bool', DIM[a.t]), c: a.c.map((x, i) => `(${x} ${op} ${b.c[i]})`) });
  }
  const call = (name, args) => {
    if (DIM[name]) return construct(name, args);
    if (functions.has(name)) {
      const f = functions.get(name);
      const want = f.params.map((q) => q.t).join();
      if (want !== args.map((a) => a.t).join()) fail(`${name}(${args.map((a) => a.t).join()}) wants (${want})`);
      const n = `t${id++}`;
      out.push(`const ${n} = ${f.js}(${args.flatMap((a) => a.c).join(', ')});`);
      return { t: f.t, c: DIM[f.t] === 1 ? [n] : Array.from({ length: DIM[f.t] }, (_, i) => `${n}[${i}]`) };
    }
    if (!FN[name]) fail(`no function ${name}`);
    return FN[name](...args);
  };
  const primary = () => {
    const t = tk[p++];
    if (t.k === 'n') {
      if (/u$/.test(t.v)) return { t: 'uint', c: [String(Number(t.v.slice(0, -1)))] };
      if (/^0x/.test(t.v) || /^\d+$/.test(t.v)) return { t: 'int', c: [String(Number(t.v))] };
      return { t: 'float', c: [String(Number(t.v))] };
    }
    if (t.v === '(') { const e = expr(); eat(')'); return e; }
    if (t.v === 'true' || t.v === 'false') return { t: 'bool', c: [t.v] };
    if (t.k !== 'i') return fail(`unexpected ${t.v}`);
    if (peek('(')) {
      p++;
      const args = [];
      while (!peek(')')) { args.push(expr()); take(','); }
      eat(')');
      return call(t.v, args);
    }
    const v = find(t.v);
    return v.arr ? { ...v } : { t: v.t, c: v.c.slice(), lv: v, s: v.s };
  };
  const postfix = () => {
    let e = primary();
    for (;;) {
      if (take('.')) {
        const name = tk[p++].v;
        const ix = [...name].map((ch) => SWIZ[ch]);
        if (ix.some((i) => i === undefined || i >= e.c.length)) fail(`.${name} of ${e.t}`);
        e = { t: vecOf(baseOf(e.t), ix.length), c: ix.map((i) => e.c[i]), lv: e.lv };
      } else if (take('[')) {
        const i = expr();
        eat(']');
        if (e.arr) {
          const at = tmp(i.c[0]);
          const n = DIM[e.t];
          e = { t: e.t, c: Array.from({ length: n }, (_, k) => `${e.n}[${at} * ${n} + ${k}]`), lv: e };
        } else {
          const n = e.t === 'mat4' ? 4 : e.t === 'mat3' ? 3 : 1;
          if (!/^\d+$/.test(i.c[0])) fail('index that is not a constant');
          const k = Number(i.c[0]);
          e = n > 1 ? { t: vecOf('float', n), c: e.c.slice(k * n, k * n + n), lv: e.lv } : { t: baseOf(e.t), c: [e.c[k]], lv: e.lv };
        }
      } else return e;
    }
  };
  const unary = () => {
    if (take('-')) { const e = unary(); return { t: e.t, c: e.c.map((x) => (/^\d/.test(x) ? `(-${x})` : `(-${x})`)) }; }
    if (take('+')) return unary();
    if (take('!')) { const e = unary(); return { t: 'bool', c: [`(!${e.c[0]})`] }; }
    if (take('~')) { const e = unary(); return { t: e.t, c: e.c.map((x) => `(~${x})`) }; }
    return postfix();
  };
  const climb = (min) => {
    let a = unary();
    while (tk[p] && tk[p].k === 'o' && PREC[tk[p].v] >= min) {
      const op = tk[p++].v;
      const b = climb(PREC[op] + 1);
      a = binary(op, a, b);
    }
    return a;
  };
  function expr() {
    const a = climb(1);
    if (!take('?')) return a;
    const c = tmp(a.c[0]);
    const x = expr();
    eat(':');
    const y = expr();
    if (x.t !== y.t) fail(`? : of ${x.t}, ${y.t}`);
    return { t: x.t, c: x.c.map((v, i) => `(${c} ? ${v} : ${y.c[i]})`) };
  }
  const isType = (v) => Object.hasOwn(DIM, v);
  const block = () => {
    scopes.push(new Map());
    if (take('{')) { while (!peek('}')) statement(); p++; } else statement();
    scopes.pop();
  };
  let ret = null;
  function assign(end) {
    if (peek('++') || peek('--')) { const op = tk[p++].v; const e = postfix(); out.push(`${e.c[0]} = (${e.c[0]} ${op[0]} 1) | 0;`); if (end) eat(end); return; }
    const e = postfix();
    if (take('++')) { out.push(`${e.c[0]} = (${e.c[0]} + 1) | 0;`); if (end) eat(end); return; }
    if (take('--')) { out.push(`${e.c[0]} = (${e.c[0]} - 1) | 0;`); if (end) eat(end); return; }
    const op = tk[p++].v;
    let v = expr();
    if (op !== '=') v = binary(op.slice(0, -1), { t: e.t, c: e.c }, v);
    if (v.t !== e.t) fail(`assign ${v.t} to ${e.t}`);
    // every lane is copied first: `a = a.yx` reads the old ones
    const h = e.c.length > 1 ? { c: v.c.map((x) => { const n = `t${id++}`; out.push(`const ${n} = ${x};`); return n; }) } : v;
    out.push(e.c.map((x, i) => `${x} = ${h.c[i]};`).join(' '));
    if (end) eat(end);
  }
  function statement() {
    const t = tk[p];
    if (t.v === '{') { out.push('{'); block(); out.push('}'); return; }
    if (t.v === ';') { p++; return; }
    if (t.v === 'const') { p++; statement(); return; }
    if (t.v === 'if') {
      p++; eat('(');
      const c = expr();
      if (c.t !== 'bool') fail(`if of ${c.t}`);
      eat(')');
      out.push(`if (${c.c[0]}) {`);
      block();
      out.push('}');
      if (take('else')) { out.push('else {'); block(); out.push('}'); }
      return;
    }
    if (t.v === 'for') {
      p++; eat('(');
      scopes.push(new Map());
      out.push('{');
      statement();
      out.push('for (;;) {');
      const c = expr();
      eat(';');
      out.push(`if (!${c.c[0]}) break;`);
      const at = p;
      let deep = 1;
      while (deep) { if (peek('(')) deep++; if (peek(')')) deep--; p++; }
      const label = `L${id++}`;
      out.push(`${label}: {`);
      loops.push(label);
      block();
      loops.pop();
      out.push('}');
      const after = p;
      p = at;
      assign(null);
      p = after;
      out.push('} }');
      scopes.pop();
      return;
    }
    if (t.v === 'return') {
      p++;
      if (take(';')) { out.push('return;'); return; }
      const e = expr();
      eat(';');
      if (e.t !== ret) fail(`return ${e.t} for ${ret}`);
      out.push(e.c.length === 1 ? `return ${e.c[0]};` : `return [${e.c.join(', ')}];`);
      return;
    }
    if (t.v === 'discard') { p++; eat(';'); out.push('return true;'); return; }
    if (t.v === 'break') { p++; eat(';'); out.push('break;'); return; }
    if (t.v === 'continue') { p++; eat(';'); out.push(`break ${loops[loops.length - 1]};`); return; }
    if (t.k === 'i' && isType(t.v) && tk[p + 1].k === 'i') {
      p++;
      do {
        const name = tk[p++].v;
        let arr = 0;
        if (take('[')) { arr = Number(tk[p++].v); eat(']'); }
        let init = null;
        if (take('=')) { const e = expr(); if (e.t !== t.v) fail(`${t.v} ${name} = ${e.t}`); init = hold(e).c; }
        declare(t.v, name, init, arr);
      } while (take(','));
      eat(';');
      return;
    }
    assign(';');
  }
  const loops = [];
  const head = [];
  let main = '';
  const qualifiers = new Set(['flat', 'smooth', 'centroid', 'highp', 'mediump', 'lowp', 'invariant', 'const']);
  if (stage === 'vertex') {
    scopes[0].set('gl_Position', { t: 'vec4', c: [0, 1, 2, 3].map((i) => `O[${i}]`) });
    scopes[0].set('gl_PointSize', { t: 'float', c: ['point_'] });
    scopes[0].set('gl_InstanceID', { t: 'int', c: ['iid'] });
    scopes[0].set('gl_VertexID', { t: 'int', c: ['vid'] });
  } else {
    scopes[0].set('gl_FragCoord', { t: 'vec4', c: ['fx', 'fy', 'fz', '1'] });
    scopes[0].set('gl_FrontFacing', { t: 'bool', c: ['front'] });
  }
  let inAt = 0;
  let outAt = 4;
  while (p < tk.length) {
    if (take(';')) continue;
    if (peek('layout')) { p++; while (!take(')')) p++; }
    while (tk[p] && qualifiers.has(tk[p].v)) p++;
    if (take('uniform')) {
      while (qualifiers.has(tk[p].v)) p++;
      if (tk[p].k === 'i' && tk[p + 1].v === '{') {
        p += 2;
        while (!take('}')) {
          const t = tk[p++].v; const name = tk[p++].v;
          let arr = 0;
          if (take('[')) { arr = Number(tk[p++].v); eat(']'); }
          eat(';');
          uniforms.push({ t, name, arr });
          if (arr) scopes[0].set(name, { t, arr, n: `U.${name}` });
          else {
            const c = Array.from({ length: DIM[t] }, (_, i) => `${name}_${i}`);
            head.push(`const ${c.map((x, i) => `${x} = ${DIM[t] === 1 ? `U.${name}` : `U.${name}[${i}]`}`).join(', ')};`);
            scopes[0].set(name, { t, c });
          }
        }
        if (tk[p].k === 'i') p++;
        eat(';');
      } else {
        const t = tk[p++].v; const name = tk[p++].v;
        eat(';');
        samplers.push(name);
        head.push(`const ${name} = X.${name};`);
        scopes[0].set(name, { t, c: [], s: name });
      }
      continue;
    }
    if (peek('in') || peek('out')) {
      const dir = tk[p++].v;
      while (qualifiers.has(tk[p].v)) p++;
      const t = tk[p++].v; const name = tk[p++].v;
      eat(';');
      const n = DIM[t];
      if (dir === 'in') { ins.push({ t, name, at: inAt }); scopes[0].set(name, { t, c: Array.from({ length: n }, (_, i) => `I[${inAt + i}]`) }); inAt += n; } else if (stage === 'fragment') { scopes[0].set(name, { t, c: [0, 1, 2, 3].slice(0, n).map((i) => `O[${i}]`) }); } else {
        outs.push({ t, name, at: outAt - 4 });
        const at = outAt;
        scopes[0].set(name, { t, c: Array.from({ length: n }, (_, i) => `O[${at + i}]`) });
        outAt += n;
      }
      continue;
    }
    const t = tk[p++].v;
    const name = tk[p++].v;
    if (take('(')) {
      const params = [];
      while (!take(')')) {
        while (qualifiers.has(tk[p].v) || tk[p].v === 'in') p++;
        if (tk[p].v === 'void') { p++; continue; }
        const pt = tk[p++].v; const pn = tk[p++].v;
        params.push({ t: pt, name: pn });
        take(',');
      }
      if (take(';')) continue;
      const was = out;
      out = [];
      scopes.push(new Map());
      if (name === 'main') {
        eat('{');
        while (!peek('}')) statement();
        p++;
        main = out.join('\n');
      } else {
        ret = t;
        const args = [];
        for (const q of params) {
          const c = Array.from({ length: DIM[q.t] }, (_, i) => `${q.name}_${id}_${i}`);
          id++;
          args.push(...c);
          scopes[scopes.length - 1].set(q.name, { t: q.t, c });
        }
        functions.set(name, { t, params, js: `f_${name}` });
        eat('{');
        while (!peek('}')) statement();
        p++;
        head.push(`function f_${name}(${args.join(', ')}) {\n${out.join('\n')}\n}`);
        ret = null;
      }
      scopes.pop();
      out = was;
      continue;
    }
    // a global variable: a local of the main function
    let arr = 0;
    if (take('[')) { arr = Number(tk[p++].v); eat(']'); }
    if (take('=')) expr();
    eat(';');
    const n = `${name}_g`;
    if (arr) { head.push(`const ${n} = new Float64Array(${arr * DIM[t]});`); scopes[0].set(name, { t, arr, n }); } else {
      const c = Array.from({ length: DIM[t] }, (_, i) => `${n}_${i}`);
      head.push(`let ${c.map((x) => `${x} = ${t[0] === 'b' ? 'false' : 0}`).join(', ')};`);
      scopes[0].set(name, { t, c });
    }
  }
  const args = stage === 'vertex' ? 'I, O, iid, vid' : 'I, O, fx, fy, fz, front';
  const js = `"use strict"; let point_ = 1;\n${head.join('\n')}\nreturn function run(${args}) {\n${main}\nreturn false;\n}`;
  // eslint-disable-next-line no-new-func
  const factory = new Function('U', 'X', 'H', js);
  return {
    uniforms, samplers, ins, outs, size: { ins: inAt, outs: outAt - 4 }, js, ops: js.length, make: (U, X, H) => factory(U, X, H),
  };
}

/** What the shaders call, with a count of what GLSL leaves undefined. */
export function createHelpers() {
  const bad = {
    pow: 0, sqrt: 0, log: 0, smoothstep: 0, normalize: 0, nan: 0,
  };
  return {
    bad,
    fract: (x) => x - Math.floor(x),
    mod: (x, y) => x - y * Math.floor(x / y),
    // a negative to the constant 2 is what every shader compiler folds to a product
    pow: (a, b) => { if (a < 0 && b !== 2) { bad.pow++; return NaN; } return a ** b; },
    sqrt: (x) => { if (x < 0) bad.sqrt++; return Math.sqrt(x); },
    log: (x) => { if (x <= 0) bad.log++; return Math.log(x); },
    inv: (d) => { if (!(d > 0)) bad.normalize++; return 1 / Math.sqrt(d); },
    smoothstep: (a, b, x) => {
      if (a >= b) bad.smoothstep++;
      const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return t * t * (3 - 2 * t);
    },
    texel: (s, x, y, k) => (k < s.n ? s.data[(y * s.w + x) * s.n + k] : k === 3 ? 1 : 0),
    tex: (s, u, v, k) => {
      if (k >= s.n) return k === 3 ? 1 : 0;
      const at = (i, n, wrap) => (wrap ? ((i % n) + n) % n : Math.min(n - 1, Math.max(0, i)));
      const read = (i, j) => s.data[(at(j, s.h, s.wrapT) * s.w + at(i, s.w, s.wrapS)) * s.n + k];
      if (s.near) return read(Math.floor(u * s.w), Math.floor(v * s.h));
      const x = u * s.w - 0.5;
      const y = v * s.h - 0.5;
      const i = Math.floor(x);
      const j = Math.floor(y);
      const top = read(i, j) + (read(i + 1, j) - read(i, j)) * (x - i);
      return top + (read(i, j + 1) + (read(i + 1, j + 1) - read(i, j + 1)) * (x - i) - top) * (y - j);
    },
  };
}

/** A renderer that answers what three's node builder asks of one. */
function fakeRenderer(S, T, size) {
  return {
    backend: {
      isWebGLBackend: true, extensions: { has: () => true, get: () => null }, capabilities: {}, hasFeature: () => false,
      utils: { getTextureSampleData: () => ({ primarySamples: 1, isMSAA: false }) },
    },
    library: new T.StandardNodeLibrary(), contextNode: S.context({}), coordinateSystem: T.WebGLCoordinateSystem, lighting: { enabled: false },
    getRenderTarget: () => null, getOutputRenderTarget: () => null, getMRT: () => null, hasFeature: () => false, hasCompatibility: () => true,
    getDrawingBufferSize: (v) => v.set(size[0], size[1]), getViewport: (v) => v.set(0, 0, size[0], size[1]), getPixelRatio: () => 1, getSize: (v) => v.set(size[0], size[1]),
    toneMapping: 0, outputColorSpace: 'srgb-linear', currentColorSpace: 'srgb-linear', currentToneMapping: 0, shadowMap: {},
    highPrecision: false, logarithmicDepthBuffer: false, reversedDepthBuffer: false, debug: { checkShaderErrors: false, diagnostics: { keywords: false } },
    currentSamples: 0, samples: 0,
  };
}

/** The shaders of `mesh`. `renderer`: the one an earlier call gave back, to build as a page does, where one renderer builds them all
 * (three keeps a function with a layout per renderer). */
const NUMBER = String.raw`\s*-?\d+(?:\.\d*)?(?:e[-+]?\d+)?\s*`;
const PLAIN_SUM = new RegExp(String.raw`\b(?:mix|smoothstep)\((?:${NUMBER},){2}${NUMBER}\)`, 'g');
export const plainSums = (shader) => shader.match(PLAIN_SUM) ?? [];

export function buildShaders(T, S, mesh, camera, scene, size = [640, 360], Builder = T.GLSLNodeBuilder, renderer = fakeRenderer(S, T, size)) {
  const b = new Builder(mesh, renderer);
  Object.assign(b, {
    scene, material: mesh.material, camera, lightsNode: null, environmentNode: null, fogNode: null, clippingContext: null,
  });
  b.context.material = mesh.material;
  b.build();
  const refused = plainSums(b.vertexShader + b.fragmentShader);
  if (refused.length > 0) throw new Error(`${mesh.material.name}: Firefox refuses ${refused.join(' and ')}`);
  return { builder: b, renderer, vertexShader: b.vertexShader, fragmentShader: b.fragmentShader };
}

const plain = (v) => {
  if (typeof v === 'number' || typeof v === 'boolean') return Number(v);
  if (v?.isColor) return [v.r, v.g, v.b];
  if (v?.elements) return Array.from(v.elements);
  if (v?.isVector2) return [v.x, v.y];
  if (v?.isVector3) return [v.x, v.y, v.z];
  if (v?.isVector4 || v?.isQuaternion) return [v.x, v.y, v.z, v.w];
  return v;
};

export function createSoftGl({ T, S, width, height }) {
  const H = createHelpers();
  const rgb = new Float32Array(width * height * 3);
  const depth = new Float32Array(width * height).fill(2);
  const programs = new Map();
  const size = [width, height];

  function programOf(mesh, camera, scene) {
    if (programs.has(mesh.material)) return programs.get(mesh.material);
    const made = buildShaders(T, S, mesh, camera, scene, size);
    const vs = compileGlsl(made.vertexShader, 'vertex');
    const fs = compileGlsl(made.fragmentShader, 'fragment');
    // the varying of each fragment input, in the vertex stage's output
    const map = fs.ins.map((v) => {
      const o = vs.outs.find((q) => q.name === v.name);
      if (!o) throw new Error(`no varying ${v.name}`);
      return o;
    });
    const prog = { ...made, vs, fs, map };
    programs.set(mesh.material, prog);
    return prog;
  }

  /** The uniforms' values now, by the builder's names. */
  function valuesOf(prog, mesh, camera, scene) {
    const b = prog.builder;
    const frame = new T.NodeFrame();
    Object.assign(frame, {
      object: mesh, camera, scene, material: mesh.material, renderer: prog.renderer, renderId: 1, frameId: 1,
    });
    const U = {};
    const X = {};
    for (const stage of ['vertex', 'fragment']) {
      for (const un of b.uniforms[stage]) {
        const { node } = un;
        if (node.updateType && node.updateType !== 'none') node.update(frame);
        for (const up of b.updateNodes) if (up !== node) up.update?.(frame);
        if (un.type === 'texture' || node.isTextureNode) {
          const img = node.value.image;
          const data = node.value.type === T.HalfFloatType ? Float32Array.from(img.data, T.DataUtils.fromHalfFloat) : img.data;
          X[un.name] = {
            data, w: img.width, h: img.height, n: Math.max(1, Math.round(data.length / (img.width * img.height))),
            near: node.value.magFilter === T.NearestFilter, wrapS: node.value.wrapS === T.RepeatWrapping, wrapT: node.value.wrapT === T.RepeatWrapping,
          };
        } else if (node.isBufferNode || node.isUniformArrayNode || node.array) {
          U[un.name] = node.value;
        } else U[un.name] = plain(un.value);
      }
    }
    return { U, X };
  }

  /** Run `mesh`'s vertex stage: `{ prog, n, inst, stride, out }` (`out` the clip position and the varyings per vertex). */
  function vertices(mesh, camera, scene) {
    const prog = programOf(mesh, camera, scene);
    const { U, X } = valuesOf(prog, mesh, camera, scene);
    const run = prog.vs.make(U, X, H);
    const g = mesh.geometry;
    const n = g.attributes.position.count;
    const inst = g.isInstancedBufferGeometry ? g.instanceCount : (mesh.count ?? 1);
    const stride = 4 + prog.vs.size.outs;
    const out = new Float32Array(n * inst * stride);
    const I = new Float64Array(prog.vs.size.ins);
    const O = new Float64Array(stride);
    const attrs = prog.vs.ins.map((v) => {
      const own = prog.builder.attributes.find((q) => q.name === v.name);
      const a = g.attributes[v.name] ?? own?.node?.value ?? prog.builder.bufferAttributes.find((q) => q.name === v.name)?.node?.attribute;
      if (!a) throw new Error(`no attribute ${v.name}`);
      return {
        a, at: v.at, k: DIM[v.t], per: a.isInstancedBufferAttribute || a.data?.isInstancedInterleavedBuffer,
      };
    });
    const get = ['getX', 'getY', 'getZ', 'getW'];
    for (let i = 0; i < inst; i++) {
      for (const q of attrs) if (q.per) for (let k = 0; k < q.k; k++) I[q.at + k] = k < q.a.itemSize ? q.a[get[k]](i) : k === 3 ? 1 : 0;
      for (let v = 0; v < n; v++) {
        for (const q of attrs) if (!q.per) for (let k = 0; k < q.k; k++) I[q.at + k] = k < q.a.itemSize ? q.a[get[k]](v) : k === 3 ? 1 : 0;
        run(I, O, i, v);
        out.set(O, (i * n + v) * stride);
      }
    }
    return {
      prog, n, inst, stride, out, U, X,
    };
  }

  /** The pixels of triangle (a, b, c) of the vertex run `V`: `put(pixel, w0, w1, w2, z, x, y, front)`. */
  function raster(V, a, b, c, side, put) {
    const { out, stride } = V;
    const A = a * stride; const B = b * stride; const C = c * stride;
    const x0 = out[A]; const y0 = out[A + 1]; const w0 = out[A + 3];
    const x1 = out[B]; const y1 = out[B + 1]; const w1 = out[B + 3];
    const x2 = out[C]; const y2 = out[C + 1]; const w2 = out[C + 3];
    const near = 1e-3;
    if (w0 < near && w1 < near && w2 < near) return;
    // homogeneous edge functions: no clipping is needed, a part behind the camera has a negative sum
    const a0 = y1 * w2 - y2 * w1; const b0 = x2 * w1 - x1 * w2; const c0 = x1 * y2 - x2 * y1;
    const a1 = y2 * w0 - y0 * w2; const b1 = x0 * w2 - x2 * w0; const c1 = x2 * y0 - x0 * y2;
    const a2 = y0 * w1 - y1 * w0; const b2 = x1 * w0 - x0 * w1; const c2 = x0 * y1 - x1 * y0;
    const det = x0 * a0 + y0 * b0 + w0 * c0;
    if (!(Math.abs(det) > 1e-12)) return;
    const front = det > 0;
    if ((side === 0 && !front) || (side === 1 && front)) return;
    let lx = Infinity; let hx = -Infinity; let ly = Infinity; let hy = -Infinity;
    const see = (x, y, w) => { const u = x / w; const v = y / w; if (u < lx) lx = u; if (u > hx) hx = u; if (v < ly) ly = v; if (v > hy) hy = v; };
    const cut = (xa, ya, wa, xb, yb, wb) => {
      if (wa >= near) see(xa, ya, wa);
      if ((wa >= near) !== (wb >= near)) { const t = (near - wa) / (wb - wa); see(xa + (xb - xa) * t, ya + (yb - ya) * t, near); }
    };
    cut(x0, y0, w0, x1, y1, w1); cut(x1, y1, w1, x2, y2, w2); cut(x2, y2, w2, x0, y0, w0);
    const px0 = Math.max(0, Math.ceil((lx * 0.5 + 0.5) * width - 0.5)); const px1 = Math.min(width - 1, Math.floor((hx * 0.5 + 0.5) * width - 0.5));
    const py0 = Math.max(0, Math.ceil((ly * 0.5 + 0.5) * height - 0.5)); const py1 = Math.min(height - 1, Math.floor((hy * 0.5 + 0.5) * height - 0.5));
    if (px0 > px1 || py0 > py1) return;
    const s = 1 / det;
    const z0 = out[A + 2]; const z1 = out[B + 2]; const z2 = out[C + 2];
    for (let py = py0; py <= py1; py++) {
      const y = ((py + 0.5) / height) * 2 - 1;
      for (let px = px0; px <= px1; px++) {
        const x = ((px + 0.5) / width) * 2 - 1;
        const e0 = (a0 * x + b0 * y + c0) * s;
        const e1 = (a1 * x + b1 * y + c1) * s;
        const e2 = (a2 * x + b2 * y + c2) * s;
        if (e0 < 0 || e1 < 0 || e2 < 0) continue;
        const sum = e0 + e1 + e2;
        if (!(sum > 0)) continue;
        const z = z0 * e0 + z1 * e1 + z2 * e2;
        if (z < -1 || z > 1) continue;
        put((height - 1 - py) * width + px, e0 / sum, e1 / sum, e2 / sum, z, px + 0.5, py + 0.5, front);
      }
    }
  }
  const indexOf = (g) => (g.index ? g.index.array : Uint32Array.from({ length: g.attributes.position.count }, (_, i) => i));

  function shader(V, material) {
    const run = V.prog.fs.make(V.U, V.X, H);
    const I = new Float64Array(V.prog.fs.size.ins);
    const O = new Float64Array(4);
    const { out, stride } = V;
    const pairs = V.prog.fs.ins.map((v, i) => [v.at, V.prog.map[i].at + 4, DIM[v.t]]);
    return (a, b, c, w0, w1, w2, x, y, z, front) => {
      for (const [to, from, n] of pairs) {
        for (let k = 0; k < n; k++) I[to + k] = out[a * stride + from + k] * w0 + out[b * stride + from + k] * w1 + out[c * stride + from + k] * w2;
      }
      if (run(I, O, x, y, z * 0.5 + 0.5, front)) return null;
      if (!(O[0] + O[1] + O[2] + O[3] === O[0] + O[1] + O[2] + O[3])) { H.bad.nan++; H.bad.where ??= material.name; return null; }
      return O;
    };
  }

  function draw(scene, camera) {
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    scene.updateMatrixWorld(true);
    const list = [];
    scene.traverseVisible((o) => { if (o.geometry && o.material && (o.count ?? 1) > 0) list.push(o); });
    const solid = list.filter((o) => !o.material.transparent).sort((a, b) => a.renderOrder - b.renderOrder);
    const clear = list.filter((o) => o.material.transparent).sort((a, b) => a.renderOrder - b.renderOrder);
    const stats = [];
    // the opaque ones: which triangle each pixel shows, then each pixel shaded once
    const owner = new Int32Array(width * height).fill(-1);
    const tri = new Int32Array(width * height);
    const bary = new Float32Array(width * height * 2);
    const runs = [];
    for (const mesh of solid) {
      const V = vertices(mesh, camera, scene);
      const ix = indexOf(mesh.geometry);
      const me = runs.length;
      runs.push({ V, mesh, ix, facing: null });
      const { side } = mesh.material;
      const cutout = /discard/.test(V.prog.fragmentShader);
      const shade = cutout ? shader(V, mesh.material) : null;
      for (let i = 0; i < V.inst; i++) {
        for (let k = 0; k + 2 < ix.length; k += 3) {
          const a = i * V.n + ix[k]; const b = i * V.n + ix[k + 1]; const c = i * V.n + ix[k + 2];
          raster(V, a, b, c, side, (q, w0, w1, w2, z, x, y, front) => {
            if (z >= depth[q]) return;
            if (shade && !shade(a, b, c, w0, w1, w2, x, y, z, front)) return;
            if (mesh.material.depthWrite) depth[q] = z;
            owner[q] = me; tri[q] = (i * ix.length + k) * (front ? 1 : -1) - (front ? 0 : 1); bary[q * 2] = w0; bary[q * 2 + 1] = w1;
          });
        }
      }
      stats.push([mesh.material.name || mesh.name || 'mesh', V.n * V.inst, (ix.length / 3) * V.inst]);
    }
    const shades = runs.map((r) => shader(r.V, r.mesh.material));
    for (let q = 0; q < owner.length; q++) {
      if (owner[q] < 0) continue;
      const r = runs[owner[q]];
      const front = tri[q] >= 0;
      const at = front ? tri[q] : -tri[q] - 1;
      const i = Math.floor(at / r.ix.length);
      const k = at - i * r.ix.length;
      const px = q % width;
      const O = shades[owner[q]](i * r.V.n + r.ix[k], i * r.V.n + r.ix[k + 1], i * r.V.n + r.ix[k + 2], bary[q * 2], bary[q * 2 + 1], 1 - bary[q * 2] - bary[q * 2 + 1], px + 0.5, height - Math.floor(q / width) - 0.5, depth[q], front);
      if (O) { rgb[q * 3] = O[0]; rgb[q * 3 + 1] = O[1]; rgb[q * 3 + 2] = O[2]; }
    }
    for (const mesh of clear) {
      const V = vertices(mesh, camera, scene);
      const ix = indexOf(mesh.geometry);
      const shade = shader(V, mesh.material);
      const add = mesh.material.blending === T.AdditiveBlending;
      const { side } = mesh.material;
      let filled = 0;
      for (let i = 0; i < V.inst; i++) {
        for (let k = 0; k + 2 < ix.length; k += 3) {
          const a = i * V.n + ix[k]; const b = i * V.n + ix[k + 1]; const c = i * V.n + ix[k + 2];
          raster(V, a, b, c, side, (q, w0, w1, w2, z, x, y, front) => {
            if (mesh.material.depthTest && z >= depth[q]) return;
            const O = shade(a, b, c, w0, w1, w2, x, y, z, front);
            if (!O) return;
            filled++;
            const al = Math.min(1, Math.max(0, O[3]));
            for (let j = 0; j < 3; j++) rgb[q * 3 + j] = O[j] * al + rgb[q * 3 + j] * (add ? 1 : 1 - al);
            if (mesh.material.depthWrite) depth[q] = z;
          });
        }
      }
      stats.push([mesh.material.name || mesh.name || 'mesh', V.n * V.inst, (ix.length / 3) * V.inst, filled / (width * height)]);
    }
    return stats;
  }
  return {
    draw, vertices, rgb, depth, bad: H.bad, programs,
  };
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export function savePng(path, w, h, bytes) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) Buffer.from(bytes.buffer, bytes.byteOffset + y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1);
  const chunk = (type, data) => {
    const b = Buffer.concat([Buffer.from(type), data]);
    let c = 0xffffffff;
    for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE((c ^ 0xffffffff) >>> 0);
    return Buffer.concat([len, b, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  writeFileSync(path, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]));
}
