/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the VJ's frame moments and the warps' frame parts (themes/voidgarden/tsl/
// moments.js): the shards, the polar curl and the four tiles as pure numbers
// (the shader is built from the same cores), and what a `V` asks of the stage (the gates, the
// envelopes, the capture of the held frame). Run: node voidgarden-moments.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cases, n } from './tally.mjs';

const THEME = '../../../bins/svolderd/web/themes/voidgarden';
const load = (path) => import(`${THEME}/${path}`);
const SOURCE = readFileSync(new URL(`${THEME}/tsl/moments.js`, import.meta.url), 'utf8');

const { okLater: ok } = cases(process.argv[2]);

const M = await load('tsl/moments.js');
const { createV } = await load('vj/state.js');

/** The stage's `parts` without a GPU: only the uniform maker is read at rest. */
const fakeParts = () => ({ S: { uniform: (value) => ({ value }) }, held: [] });

// ---- the stage's shader graph evaluated on numbers (a stand-in for TSL: the maths the stage builds, run) ----
// A node is a list of numbers; any call the fake does not know gives DUMMY, which absorbs everything
// (the shards' and the other passes' statements), so only the maths a case reads is evaluated.
const DUMMY = new Proxy(function dummy() {}, {
  get: (t, k) => (k === Symbol.toPrimitive ? () => NaN : k === 'then' ? undefined : DUMMY),
  apply: () => DUMMY, construct: () => DUMMY, set: () => true,
});
const cmp = (c) => (c ? 1 : 0);
class Val {
  constructor(c) { this.c = c; }
  get value() { return this.c[0]; }
  set value(v) { this.c[0] = v; }
  get x() { return mk([this.c[0]]); }
  get y() { return mk([this.c[1]]); }
  get z() { return mk([this.c[2]]); }
  get w() { return mk([this.c[3]]); }
  get a() { return mk([this.c[3]]); }
  get rgb() { return mk(this.c.slice(0, 3)); }
  add(b) { return zip((p, q) => p + q, this, b); }
  sub(b) { return zip((p, q) => p - q, this, b); }
  mul(b) { return zip((p, q) => p * q, this, b); }
  div(b) { return zip((p, q) => p / q, this, b); }
  lessThan(b) { return zip((p, q) => cmp(p < q), this, b); }
  greaterThan(b) { return zip((p, q) => cmp(p > q), this, b); }
  negate() { return zip((p) => -p, this); }
  oneMinus() { return zip((p) => 1 - p, this); }
  reciprocal() { return zip((p) => 1 / p, this); }
  fract() { return zip((p) => p - Math.floor(p), this); }
  toVar() { return mk([...this.c]); }
  assign(v) { const c = num(v); if (c) this.c.splice(0, this.c.length, ...c); return this; }
  get() { return this; }
  level() { return this; }
}
const mk = (c) => new Proxy(new Val(c), { get: (t, k, r) => (k in t || typeof k === 'symbol' ? Reflect.get(t, k, r) : DUMMY) });
const num = (a) => (typeof a === 'number' ? [a] : a instanceof Val ? a.c : null);
const zip = (fn, ...args) => {
  const cs = args.map(num);
  if (cs.some((c) => !c)) return DUMMY;
  const n = Math.max(...cs.map((c) => c.length));
  return mk(Array.from({ length: n }, (_, i) => fn(...cs.map((c) => c[c.length === 1 ? 0 : i]))));
};
const vecOf = (n) => (...args) => {
  const cs = args.map(num);
  if (cs.some((c) => !c)) return DUMMY;
  const flat = cs.flat();
  return mk(flat.length === 1 ? Array(n).fill(flat[0]) : flat.slice(0, n));
};
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const SF = {
  float: (a) => zip((p) => p, a),
  vec2: vecOf(2), vec3: vecOf(3), vec4: vecOf(4),
  mix: (a, b, t) => zip((p, q, r) => p + (q - p) * r, a, b, t),
  clamp: (a, lo, hi) => zip((p, l, h) => Math.min(h, Math.max(l, p)), a, lo, hi),
  smoothstep: (a, b, x) => zip(sstep, a, b, x),
  abs: (a) => zip(Math.abs, a), floor: (a) => zip(Math.floor, a), fract: (a) => zip((p) => p - Math.floor(p), a),
  sin: (a) => zip(Math.sin, a), cos: (a) => zip(Math.cos, a), sqrt: (a) => zip(Math.sqrt, a), exp: (a) => zip(Math.exp, a),
  pow: (a, b) => zip(Math.pow, a, b), min: (a, b) => zip(Math.min, a, b), max: (a, b) => zip(Math.max, a, b),
  atan: (y, x) => zip(Math.atan2, y, x),
  select: (c, a, b) => zip((k, p, q) => (k ? p : q), c, a, b),
  length: (a) => (num(a) ? mk([Math.hypot(...num(a))]) : DUMMY),
  dot: (a, b) => (num(a) && num(b) ? mk([num(a).reduce((s, p, i) => s + p * num(b)[i], 0)]) : DUMMY),
  cross: (a, b) => (num(a) && num(b) ? mk([
    a.c[1] * b.c[2] - a.c[2] * b.c[1], a.c[2] * b.c[0] - a.c[0] * b.c[2], a.c[0] * b.c[1] - a.c[1] * b.c[0],
  ]) : DUMMY),
  fwidth: () => mk([0]),
  uniform: (v) => {
    if (typeof v === 'number') return mk([v]);
    if (!v || typeof v.x !== 'number') return DUMMY;
    const node = mk([v.x, v.y]);
    Object.defineProperty(node, 'value', { value: { set: (a, b) => { node.c[0] = a; node.c[1] = b; } } });
    return node;
  },
  texture: (tex) => ({ value: tex, sample: () => mk([0.5, 0.5, 0.5, 1]) }),
  If: (c, fn) => { if (c instanceof Val && c.c[0]) fn(); return DUMMY; },
};
const FN_OF = new Map();
const S = new Proxy(SF, { get: (t, k) => (k in t ? t[k] : DUMMY) });
SF.Fn = (f) => () => { const v = f(); if (v && typeof v === 'object') FN_OF.set(v, f); return v; };
SF.screenUV = mk([0, 0]);
SF.uniformArray = () => DUMMY;

/** `parts` that let the stage build its whole graph on numbers, and a renderer that counts its draws. */
function evalParts({ depth } = {}) {
  const log = { targets: 0, quads: 0 };
  const quads = [];
  class QuadMesh {
    constructor(material) { this.material = material; quads.push(this); }
    render() { log.quads++; }
  }
  class NodeMaterial {
    set fragmentNode(v) { this.node = v; this.fn = FN_OF.get(v); }
    get fragmentNode() { return this.node; }
    dispose() {}
  }
  class Vec { constructor(x = 0, y = 0) { this.x = x; this.y = y; } set(x, y) { this.x = x; this.y = y; } }
  class RenderTarget {
    constructor(w, h) { this.width = w; this.height = h; this.texture = {}; }
    setSize(w, h) { this.width = w; this.height = h; }
    dispose() {}
  }
  const T = { QuadMesh, NodeMaterial, Vector2: Vec, Vector4: Vec, RenderTarget, HalfFloatType: 1, WebGPUCoordinateSystem: 1 };
  const renderer = {
    coordinateSystem: 1,
    getDrawingBufferSize(v) { v.x = 1920; v.y = 1080; },
    setRenderTarget() { log.targets++; },
  };
  const held = [{ texture: {} }];
  held.share = 1;
  held.capture = () => true;
  const parts = {
    S, T, held, renderer,
    lib: { h13: (v) => mk([M.hashOf(...v.c)]) },
    u: { colA: mk([0.9, 0.5, 0.3]) },
    uniforms: { res: mk([1600, 1000]), viewProjInv: { mul: () => mk([0, 0, 0, 1]) } },
    depthTex: depth ? { sample: (p) => mk([depth(p.c[0], p.c[1])]) } : undefined,
    camera: depth ? { near: 0.1, far: 1000 } : undefined,
  };
  return { parts, log, quads, renderer };
}
const here = (x, y) => { SF.screenUV.c[0] = x; SF.screenUV.c[1] = y; return SF.screenUV; };

await ok('the_wire_pass_draws_only_while_the_wire_runs', () => {
  const { parts, log, renderer } = evalParts();
  const stage = M.createMomentStage(parts);
  const V = createV();
  V.level = 1;
  V.moment.kind = 'wire';
  V.moment.dur = 4;
  V.moment.k = 1;
  V.moment.age = 0;
  stage.uv(mk([0.5, 0.5]));
  stage.color(mk([0.5, 0.5, 0.5]), mk([0.5, 0.5]));
  stage.update(V, { budget: { vjfx: true } });
  assert.equal(stage.strengths.wire.value, 0, 'wire strength 0 at the start');
  stage.render(renderer);
  assert.equal(log.quads, 0, 'the wire pass draws nothing at rest');
  assert.equal(log.targets, 0, 'and sets no render target at rest');
  V.moment.age = 2;
  stage.update(V, { budget: { vjfx: true } });
  assert.ok(stage.strengths.wire.value > 0.9);
  stage.render(renderer);
  assert.ok(log.quads >= 1, 'the wire pass draws while the wire runs');
  assert.ok(log.targets >= 1);
  assert.equal(stage.strengths.shatter.value, 0, 'the shatter pass has no part in it');
  stage.update(createV(), {});
  const before = log.quads;
  stage.render(renderer);
  assert.equal(log.quads, before, 'and stops once the wire is over');
});

await ok('the_wire_edge_taps_are_one_and_four_tenths_of_a_pixel_off', () => {
  // a depth step at x = 0.5: a pixel within 1.4 texels of it sees the step in a tap, one further away does not
  const depth = (x) => (x < 0.5 ? 0.9 : 0.99);
  const { parts, quads, renderer } = evalParts({ depth });
  const stage = M.createMomentStage(parts);
  const V = createV();
  V.level = 1;
  V.moment.kind = 'wire';
  V.moment.dur = 4;
  V.moment.k = 1;
  V.moment.age = 2;
  stage.uv(mk([0.5, 0.5]));
  stage.update(V, { budget: { vjfx: true } });
  stage.render(renderer);
  const wire = quads[1];
  assert.ok(wire?.material.fn, 'the wire pass is its own quad and material, built from its own function');
  const texel = 1 / 1920;
  const bright = (x) => { here(x, 0.5); const c = wire.material.fn().c; return c[0] + c[1] + c[2]; };
  const near = bright(0.5 - 1.2 * texel);
  const far = bright(0.5 - 1.7 * texel);
  assert.ok(near > far + 0.5, `an edge within 1.4 px (${near}) and none beyond (${far})`);
});

await ok('screens_shader_tiles_mirror_tileOf', () => {
  const stage = M.createMomentStage(evalParts().parts);
  const V = createV();
  const sizes = new Set();
  const colorIn = [0.8, 0.3, 0.5];
  const ax = 1 / Math.sqrt(3);
  const spun = (c, a) => {
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const cr = [ax * c[2] - ax * c[1], ax * c[0] - ax * c[2], ax * c[1] - ax * c[0]];
    const d = ax * (c[0] + c[1] + c[2]);
    return c.map((v, i) => v * ca + cr[i] * sa + ax * d * (1 - ca));
  };
  for (let seed = 0; seed < 40; seed++) {
    stage.update(createV(), {});
    V.level = 1;
    V.moment.kind = 'screens';
    V.moment.dur = 4;
    V.moment.k = 1;
    V.moment.age = 2;
    V.moment.seed = seed;
    stage.update(V, { budget: { vjfx: true } });
    const grid = stage.params.grid.value;
    assert.equal(grid, M.gridOf(seed), 'the stage takes the grid of the moment seed');
    sizes.add(grid * grid);
    stage.strengths.screens.value = 1;
    for (const shuffle of [0, 1, 7]) {
      stage.params.shuffle.value = shuffle * 16;
      for (let tile = 0; tile < grid * grid; tile++) {
        const tx = tile % grid;
        const ty = Math.floor(tile / grid);
        const x = (tx + 0.3) / grid;
        const y = (ty + 0.4) / grid;
        const y2 = (ty + 0.6) / grid;
        const t = M.tileOf(x, y, seed, {}, grid, shuffle);
        const p = stage.uv(mk([x, y])).c;
        const p2 = stage.uv(mk([x, y2])).c;
        assert.ok(Math.abs(p[0] - t.u) < 1e-4 && Math.abs(p[1] - t.v) < 1e-4, `source point ${tile} seed ${seed}`);
        const zoom = (p2[1] - p[1]) / 0.2;
        assert.ok(Math.abs(zoom - t.zoom) < 1e-3, `zoom ${zoom} vs ${t.zoom}`);
        assert.ok(zoom >= 0.7 - 1e-3, `the shader's crop is never magnified past 1.43 (${zoom})`);
        // the tint: the colour the shader gives the tile is the pure hue's, seam darkening included
        here(x, y);
        const got = stage.color(mk([...colorIn]), mk([x, y])).c;
        const turned = spun(colorIn, t.hue);
        const lum = 0.2126 * turned[0] + 0.7152 * turned[1] + 0.0722 * turned[2];
        const line = sstep(M.TILES.seam[0], M.TILES.seam[1], t.edge);
        for (let i = 0; i < 3; i++) {
          const want = (lum + (turned[i] - lum) * 1.5) * (1 - line);
          assert.ok(Math.abs(got[i] - want) < 1e-3, `tint ${i} tile ${tile} seed ${seed}: ${got[i]} vs ${want}`);
        }
      }
    }
  }
  assert.deepEqual([...sizes].sort((a, b) => a - b), [4, 9, 16], 'the shader walls are 4, 9 or 16 tiles');
});


await ok('shards_mirror_the_shader', () => {
  // one core, two backends: the number backend (shardAt) and the TSL one the stage builds
  assert.match(SOURCE, /shardCore\(counting/);
  assert.match(SOURCE, /\.\.\.numberOps/);
  assert.match(SOURCE, /shardCore\(shaderOps/);
  const { SHARD } = M;
  const count = SHARD.cols * SHARD.rows;
  const ASP = 1.6;
  const tab = new Float32Array(count * 8);
  const at = (x, y, prog, out = {}) => M.shardAt(x, y, prog, tab, ASP, out);
  const siteOf = (k) => [tab[k * 8], tab[k * 8 + 1]];
  const motOf = (k) => ({
    dx: tab[k * 8 + 2], dy: tab[k * 8 + 3], rot: tab[k * 8 + 4], delay: tab[k * 8 + 5],
  });
  for (const seed of [0, 1, 37, 1023]) {
    M.shardTable(seed, tab);
    // the table: 40 sites, one a cell, each falling down and turning
    for (let k = 0; k < count; k++) {
      const [sx, sy] = siteOf(k);
      const i = k % SHARD.cols;
      const j = Math.floor(k / SHARD.cols);
      assert.ok(sx * SHARD.cols >= i && sx * SHARD.cols <= i + 1, 'a site stays in its cell');
      assert.ok(sy * SHARD.rows >= j && sy * SHARD.rows <= j + 1);
      const m = motOf(k);
      assert.ok(m.dy > 0, 'a shard falls (y is down)');
      assert.ok(Math.abs(m.dx) <= 0.25 + 1e-6 && Math.abs(m.rot) <= 1.2 + 1e-6);
      assert.ok(m.delay >= 0 && m.delay <= M.SHARD.delay + 1e-6);
    }
    // at rest the shards tile the frame: each point is in the shard of the nearest site, at itself
    let seen = 0;
    let agree = 0;
    const o = {};
    for (let y = 0.013; y < 1; y += 0.037) {
      for (let x = 0.011; x < 1; x += 0.041) {
        at(x, y, 0, o);
        assert.equal(o.hit, 1, `covered at rest ${x},${y} seed ${seed}`);
        assert.ok(Math.abs(o.qx - x) < 1e-4 && Math.abs(o.qy - y) < 1e-4, 'the rest point is the point');
        let best = -1;
        let bd = Infinity;
        for (let k = 0; k < count; k++) {
          const [sx, sy] = siteOf(k);
          const d = Math.hypot((x - sx) * SHARD.cols, (y - sy) * SHARD.rows);
          if (d < bd) { bd = d; best = k; }
        }
        seen++;
        if (o.id === best) agree++;
        assert.ok(o.margin >= 0);
      }
    }
    assert.ok(agree / seen > 0.99, `the shard is the nearest site's (${agree} of ${seen}, seed ${seed})`);
  }
  M.shardTable(5, tab);
  // a shard moves down by its fall and turns about its site: the pixel at the moved site is the
  // site (it is the same shard unless another covers it), and a point of the shard maps back through
  // the move
  const prog = M.SHATTER_S.crackS + 0.9;
  let own = 0;
  for (let k = 0; k < count; k++) {
    const [sx, sy] = siteOf(k);
    const m = motOf(k);
    const f = Math.max(prog - M.SHATTER_S.crackS - m.delay, 0) / M.SHATTER_S.fallS;
    const fall = f * f * M.SHARD_FALL;
    const px = sx + m.dx * fall;
    const py = sy + m.dy * fall;
    if (px < 0 || px > 1 || py < 0 || py > 1) continue;
    const o = at(px, py, prog);
    assert.equal(o.hit, 1, `shard ${k} is drawn at its moved site`);
    if (o.id === k) {
      own++;
      assert.ok(Math.abs(o.qx - sx) < 2e-3 && Math.abs(o.qy - sy) < 2e-3, 'the moved site maps to the site');
      // a point a little off the site: forward through the turn and the scale, back through the core
      const a = m.rot * f * M.SHARD_TURN;
      const g = 1 + M.SHARD_GAP * M.gapOf(prog) + 0.21 * f;
      const rx = 0.04 / ASP;
      const ry = -0.03;
      const vx = (rx * ASP) / g;
      const vy = ry / g;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const fx = px + (vx * ca - vy * sa) / ASP;
      const fy = py + (vy * ca + vx * sa);
      const t = at(fx, fy, prog);
      if (t.id === k) {
        assert.ok(Math.abs(t.qx - (sx + rx)) < 3e-3 && Math.abs(t.qy - (sy + ry)) < 3e-3,
          `the turned point maps back (${t.qx},${t.qy}) vs ${sx + rx},${sy + ry}`);
      }
    }
  }
  assert.ok(own > 20, `most shards are the ones drawn at their moved site (${own})`);
  // they fall away: the top strip of the frame is no longer covered, and the shards fade out
  const strip = (p) => {
    let c = 0;
    let n = 0;
    for (let x = 0.01; x < 1; x += 0.02) { c += at(x, 0.02, p).hit; n++; }
    return c / n;
  };
  assert.equal(strip(0), 1);
  const done = M.SHATTER_S.crackS + M.SHARD.delay + M.SHATTER_S.fallS;
  assert.ok(strip(done) < 0.3, `the top is open once the shards fell (${strip(done)})`);
  const o = {};
  at(0.5, 0.5, 0, o);
  assert.equal(o.alpha, 1, 'a whole shard at the start');
  let faded = 0;
  for (let x = 0.01; x < 1; x += 0.05) {
    for (let y = 0.02; y < 1; y += 0.05) {
      const t = at(x, y, done + 0.5);
      if (t.hit) assert.ok(t.alpha < 0.2, 'the shards are faded by the end');
      else faded++;
    }
  }
  assert.ok(faded > 100);
  // a seed makes another break; the same seed the same
  const t1 = new Float32Array(count * 8);
  const t2 = new Float32Array(count * 8);
  M.shardTable(3, t1);
  M.shardTable(4, t2);
  assert.notDeepEqual([...t1], [...t2]);
  M.shardTable(3, t2);
  assert.deepEqual([...t1], [...t2]);
});

// ---- every break tiles the picture: each point in exactly one piece ----
const ASPECTS = [16 / 9, 21 / 9, 9 / 16];
const PATTERNS = M.SHARD_PATTERNS ?? ['shards'];

/** A convex polygon cut to the side of the line `a x + b y <= c`. */
function cut(poly, a, b, c) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const fp = a * p[0] + b * p[1] - c;
    const fq = a * q[0] + b * q[1] - c;
    if (fp <= 0) out.push(p);
    if (fp * fq < 0) out.push([p[0] + (q[0] - p[0]) * (fp / (fp - fq)), p[1] + (q[1] - p[1]) * (fp / (fp - fq))]);
  }
  return out;
}
const areaOf = (poly) => Math.abs(poly.reduce((sum, p, i) => {
  const q = poly[(i + 1) % poly.length];
  return sum + p[0] * q[1] - q[0] * p[1];
}, 0)) / 2;

/** The pieces of a table as polygons in cells, each cut by the bisectors of the sites `with_` picks. */
function piecesOf(tab, with_) {
  const { cols, rows } = M.SHARD;
  const sites = Array.from({ length: cols * rows }, (_, k) => [tab[k * 8] * cols, tab[k * 8 + 1] * rows]);
  return sites.map(([sx, sy], k) => {
    let poly = [[0, 0], [cols, 0], [cols, rows], [0, rows]];
    sites.forEach(([nx, ny], n) => {
      if (n !== k && with_(k, n)) poly = cut(poly, nx - sx, ny - sy, (nx * nx + ny * ny - sx * sx - sy * sy) / 2);
    });
    return { poly, sx, sy };
  });
}
const beside = (k, n) => Math.abs((k % 8) - (n % 8)) <= 1 && Math.abs(Math.floor(k / 8) - Math.floor(n / 8)) <= 1;

await ok('every_break_tiles_the_picture_for_every_seed', () => {
  const { cols, rows, reach } = M.SHARD;
  const tab = new Float32Array(cols * rows * 8);
  for (const pattern of PATTERNS) {
    for (let seed = 0; seed < 1024; seed++) {
      M.shardTable(seed, tab, pattern);
      // the true pieces (cut by all sites) are the ones the eight neighbours give, and fill the frame
      const near = piecesOf(tab, beside);
      const all = piecesOf(tab, () => true);
      let sum = 0;
      for (let k = 0; k < near.length; k++) {
        const a = areaOf(near[k].poly);
        assert.ok(a - areaOf(all[k].poly) < 1e-7, `${pattern} seed ${seed}: piece ${k} overlaps a far one`);
        assert.ok(a > 0.02, `${pattern} seed ${seed}: piece ${k} is a sliver (${a})`);
        sum += a;
        // no corner is farther from its site than the core looks
        for (const [x, y] of all[k].poly) {
          const r = Math.hypot(((x - all[k].sx) / cols) * Math.max(...ASPECTS), (y - all[k].sy) / rows);
          assert.ok(r < reach, `${pattern} seed ${seed}: piece ${k} is larger than reach (${r.toFixed(3)})`);
        }
      }
      assert.ok(Math.abs(sum - cols * rows) < 1e-5, `${pattern} seed ${seed}: area ${sum}`);
    }
  }
});

await ok('a_raster_finds_one_piece_at_every_point_of_every_break', () => {
  const tab = new Float32Array(M.SHARD.cols * M.SHARD.rows * 8);
  const o = {};
  for (const pattern of PATTERNS) {
    for (let seed = 0; seed < 50; seed++) {
      M.shardTable(seed * 19 + 3, tab, pattern);
      for (const aspect of ASPECTS) {
        for (let y = 0.0061; y < 1; y += 0.0413) {
          for (let x = 0.0043; x < 1; x += 0.0271) {
            M.shardAt(x, y, 0, tab, aspect, o);
            const where = `${pattern} seed ${seed * 19 + 3} at ${x},${y} aspect ${aspect.toFixed(2)}`;
            assert.equal(o.claims, 1, `${where}: ${o.claims} pieces`);
          }
        }
      }
    }
  }
});

await ok('a_break_is_the_seeds_own_and_never_the_last_one_again', () => {
  assert.ok(M.SHARD_PATTERNS.length >= 5);
  const seen = new Set();
  for (let seed = 0; seed < 1024; seed++) {
    const own = M.patternOf(seed);
    assert.equal(M.patternOf(seed, null), own, 'a given seed gives the same still');
    seen.add(own);
    for (const last of M.SHARD_PATTERNS) assert.notEqual(M.patternOf(seed, last), last);
  }
  assert.equal(seen.size, M.SHARD_PATTERNS.length, 'every break comes up');
  // on a page: the same seed twice running is two breaks
  const V = createV();
  const parts = fakeParts();
  parts.held.capture = () => {};
  const stage = M.createMomentStage(parts);
  V.level = 1;
  Object.assign(V.moment, {
    kind: 'shatter', age: 0.6, dur: 4, k: 1, seed: 9,
  });
  stage.update(V, { budget: { vjfx: true } });
  const first = stage.pattern;
  assert.equal(first, M.patternOf(9));
  V.moment.kind = null;
  stage.update(V, {});
  V.moment.kind = 'shatter';
  stage.update(V, { budget: { vjfx: true } });
  assert.notEqual(stage.pattern, first);
});

await ok('the_music_calls_the_break_and_one_song_still_brings_them_all', () => {
  const even = {
    bass: 0.5, bright: 0.5, dense: 0.5, loud: 0.5, tune: 0.5, tempo: 0.5, minor: 0.5, hum: 0.5,
  };
  const calls = {
    loud: 'shards', bright: 'honeycomb', dense: 'plates', bass: 'rings', tune: 'slant',
  };
  assert.deepEqual(Object.values(calls).sort(), [...M.SHARD_PATTERNS].sort());
  for (const [measure, name] of Object.entries(calls)) {
    for (let seed = 0; seed < 64; seed++) {
      const heard = { ...even, [measure]: 0.95 };
      assert.equal(M.patternOf(seed, null, heard), name, `${measure} calls ${name}, whatever the seed`);
      assert.notEqual(M.patternOf(seed, name, heard), name, 'never the last one again');
    }
  }
  // the stage asks the music as a break begins; a song that goes on alike goes through them all
  const V = createV();
  const parts = fakeParts();
  parts.held.capture = () => {};
  const stage = M.createMomentStage(parts);
  V.level = 1;
  V.heard = () => ({ ...even, bass: 0.95 });
  const shown = [];
  for (let n = 0; n < 16; n++) {
    Object.assign(V.moment, {
      kind: 'shatter', age: 0.6, dur: 4, k: 1, seed: 100 + n * 7,
    });
    stage.update(V, { budget: { vjfx: true } });
    shown.push(stage.pattern);
    V.moment.kind = null;
    stage.update(V, {});
  }
  assert.equal(shown[0], 'rings');
  shown.forEach((name, i) => assert.notEqual(name, shown[i - 1]));
  assert.equal(new Set(shown).size, M.SHARD_PATTERNS.length, shown.join(' '));
  assert.ok(shown.filter((name) => name === 'rings').length >= 5, `the song's own comes most: ${shown.join(' ')}`);
});

await ok('each_break_goes_its_own_way_and_all_are_gone_at_the_same_time', () => {
  const { crackS, fallS } = M.SHATTER_S;
  const tab = new Float32Array(M.SHARD.cols * M.SHARD.rows * 8);
  const o = {};
  const rowsOf = (seed) => Array.from({ length: M.SHARD.cols * M.SHARD.rows }, (_, k) => {
    const [x, y, dx, dy, rot, delay] = tab.slice(k * 8, k * 8 + 6);
    const hit = M.impactOf(seed);
    return {
      x, y, dx, dy, rot, delay, out: dx * (x - hit.x) + dy * (y - hit.y), row: Math.floor(k / M.SHARD.cols),
    };
  });
  const ways = {
    shards: (p) => p.dy > 0,
    honeycomb: (p) => p.dx === 0 && p.dy === 0 && Math.abs(p.rot) >= 3,
    plates: (p) => p.dy === 0 && p.rot === 0 && p.dx === (p.row % 2 ? -1 : 1),
    rings: (p) => p.out >= 0,
    slant: (p) => p.out <= 0 && p.rot > 0,
  };
  assert.deepEqual(Object.keys(ways), [...M.SHARD_PATTERNS]);
  for (const [pattern, goes] of Object.entries(ways)) {
    for (const seed of [2, 7, 500]) {
      M.shardTable(seed, tab, pattern);
      for (const p of rowsOf(seed)) {
        assert.ok(goes(p), `${pattern} seed ${seed}: ${JSON.stringify(p)}`);
        assert.ok(p.delay >= 0 && p.delay <= M.SHARD.delay + 1e-6, `${pattern}: delay ${p.delay}`);
      }
      let left = 0;
      for (let y = 0.02; y < 1; y += 0.04) {
        for (let x = 0.02; x < 1; x += 0.04) {
          M.shardAt(x, y, crackS + M.SHARD.delay + fallS + 0.01, tab, 16 / 9, o);
          if (o.hit && o.alpha > 0.01) left++;
        }
      }
      assert.equal(left, 0, `${pattern}: nothing is left at the end`);
    }
  }
});

await ok('planet_uv_is_identity_at_zero', () => {
  const out = [0, 0];
  for (let y = 0; y <= 1; y += 0.125) {
    for (let x = 0; x <= 1; x += 0.125) {
      M.planetUv(x, y, 0, out);
      assert.equal(out[0], x);
      assert.equal(out[1], y);
    }
  }
  // curled: the centre shows the ground (the bottom row), the rim the sky (the top), and the picture
  // is mirrored about the vertical axis (no seam)
  M.planetUv(0.5, 0.5, 1, out);
  assert.ok(out[1] > 0.95, `the centre is the ground, got ${out[1]}`);
  M.planetUv(0.5, 0.02, 1, out);
  assert.ok(out[1] < 0.2, 'the rim is the sky');
  const l = [0, 0];
  const r = [0, 0];
  M.planetUv(0.5 - 0.2, 0.55, 1, l, 1.6);
  M.planetUv(0.5 + 0.2, 0.55, 1, r, 1.6);
  assert.ok(Math.abs(l[0] - r[0]) < 1e-6 && Math.abs(l[1] - r[1]) < 1e-6, 'left and right mirror');
  // eased in: halfway sits between the two
  const half = [0, 0];
  const full = [0, 0];
  M.planetUv(0.8, 0.3, 0.5, half, 1.6);
  M.planetUv(0.8, 0.3, 1, full, 1.6);
  assert.ok(Math.abs(half[0] - 0.8) + Math.abs(half[1] - 0.3) > 0);
  assert.ok(Math.abs(half[0] - full[0]) + Math.abs(half[1] - full[1]) > 0);
});

await ok('tiles_cover_the_frame_once', () => {
  for (const seed of [0, 9, 512]) {
    for (const grid of [2, 3, 4]) {
      const count = new Array(grid * grid).fill(0);
      const hues = new Set();
      for (let j = 0; j < 48; j++) {
        for (let i = 0; i < 48; i++) {
          const t = M.tileOf((i + 0.5) / 48, (j + 0.5) / 48, seed, {}, grid);
          assert.equal(t.tile, Math.floor(i / (48 / grid)) + grid * Math.floor(j / (48 / grid)), 'the tile is its cell');
          assert.ok(t.u >= 0 && t.u <= 1 && t.v >= 0 && t.v <= 1, 'a crop stays inside the frame');
          count[t.tile]++;
          hues.add(`${t.tile}:${t.hue.toFixed(4)}`);
        }
      }
      assert.ok(count.every((c) => c === count[0]), `each pixel is in one tile, an equal share (grid ${grid})`);
      assert.equal(hues.size, grid * grid, 'one hue a tile');
    }
  }
  // the edges: x or y of 1 is the last tile, never one more
  assert.equal(M.tileOf(1, 1, 3, {}, 3).tile, 8);
  assert.equal(M.tileOf(0, 0, 3).tile, 0);
  // a mirrored tile reads its crop backwards
  const flips = new Set();
  for (let seed = 0; seed < 64; seed++) flips.add(M.tileOf(0.1, 0.1, seed).flip);
  assert.equal(flips.size, 2);
  for (let seed = 0; seed < 64; seed++) {
    const a = M.tileOf(0.05, 0.1, seed);
    const b = M.tileOf(0.45, 0.1, seed);
    assert.equal(a.flip, b.flip);
    assert.ok(a.flip ? a.u > b.u : a.u < b.u);
  }
});

await ok('screens_pick_4_9_or_16_tiles_per_seed', () => {
  const sizes = new Set();
  for (let seed = 0; seed < 200; seed++) sizes.add(M.gridOf(seed) ** 2);
  assert.deepEqual([...sizes].sort((a, b) => a - b), [4, 9, 16]);
  assert.equal(M.gridOf(77), M.gridOf(77));
});

await ok('screens_crops_stay_sharp_and_tints_oppose', () => {
  // no crop is magnified past about 1.43x: its zoom (the share of the frame it shows) is at least 0.7 (1 / 0.7 = 1.43)
  assert.ok(M.TILES.zoom >= 0.7 - 1e-9 && M.TILES.zoom + M.TILES.zoomRange <= 1 + 1e-9);
  const t = {};
  for (let seed = 0; seed < 40; seed++) {
    for (const grid of [2, 3, 4]) {
      for (let tile = 0; tile < grid * grid; tile++) {
        const x = ((tile % grid) + 0.5) / grid;
        const y = (Math.floor(tile / grid) + 0.5) / grid;
        M.tileOf(x, y, seed, t, grid, seed);
        assert.ok(t.zoom >= 0.7 - 1e-9, `crop zoom ${t.zoom}`);
      }
    }
  }
  // neighbours' tints are about half a turn apart
  for (let seed = 0; seed < 20; seed++) {
    const a = M.tileOf(0.1, 0.1, seed, {}, 3).hue;
    const b = M.tileOf(0.5, 0.1, seed, {}, 3).hue;
    let d = Math.abs(a - b) % (2 * Math.PI);
    if (d > Math.PI) d = 2 * Math.PI - d;
    assert.ok(Math.abs(d - Math.PI) <= M.TILES.jitter + 1e-6, `opposite tints ${d}`);
  }
  // the seam is wide: the black takes a tenth or more of a tile's width
  assert.ok((0.5 - M.TILES.seam[0]) * 2 >= 0.15);
});

await ok('screens_shuffle_on_each_beat_event', () => {
  const t0 = M.tileOf(0.3, 0.3, 11, {}, 3, 0);
  const t1 = M.tileOf(0.3, 0.3, 11, {}, 3, 1);
  const t2 = M.tileOf(0.3, 0.3, 11, {}, 3, 2);
  const key = (t) => `${t.u}|${t.v}|${t.hue}|${t.flip}`;
  assert.notEqual(key(t0), key(t1), 'a beat changes the crop');
  assert.notEqual(key(t1), key(t2));
  assert.equal(key(M.tileOf(0.3, 0.3, 11, {}, 3, 64)), key(t0), 'the shuffle wraps');
  assert.equal(M.tileOf(0.3, 0.3, 11, {}, 3, 0).wake, M.tileOf(0.3, 0.3, 11, {}, 3, 5).wake, 'a tile keeps its delay');
  // the stage counts the beat events of a running moment
  const stage = M.createMomentStage({ S: { uniform: (value) => ({ value }) }, held: [] });
  const V = createV();
  V.level = 1;
  V.moment.kind = 'screens';
  V.moment.dur = 4;
  V.moment.k = 1;
  V.moment.seed = 5;
  V.moment.age = 0.5;
  stage.update(V, { events: [{ type: 'beat' }] });
  const first = stage.params.shuffle.value;
  stage.update(V, { events: [{ type: 'beat' }, { type: 'beat' }] });
  assert.equal(stage.params.shuffle.value - first, 32, 'each beat event moves the shuffle (16 a beat)');
  stage.update(V, { events: [{ type: 'other' }] });
  assert.equal(stage.params.shuffle.value - first, 32);
  // each tile waits its own delay: the wake times spread over the first of the moment
  const wakes = new Set();
  for (let tile = 0; tile < 16; tile++) wakes.add(M.tileOf((tile % 4 + 0.5) / 4, (Math.floor(tile / 4) + 0.5) / 4, 3, {}, 4).wake.toFixed(4));
  assert.ok(wakes.size >= 12);
  for (const w of wakes) assert.ok(w >= 0 && w <= M.TILES.wake);
});

await ok('shatter_cracks_for_a_beat_then_falls_for_one_to_two_seconds', () => {
  const { crackS, fallS } = M.SHATTER_S;
  assert.ok(crackS >= 0.3 && crackS <= 0.7, 'the cracks last about a beat');
  assert.ok(fallS >= 1 && fallS <= 2, 'the fall takes 1 to 2 s, not under 1');
  const tab = new Float32Array(M.SHARD.cols * M.SHARD.rows * 8);
  M.shardTable(9, tab);
  const o = {};
  // through the crack beat nothing has moved: every shard is whole and at rest, the frame whole
  for (const age of [0, crackS * 0.5, crackS - 0.1]) {
    let moved = 0;
    for (let y = 0.05; y < 1; y += 0.1) {
      for (let x = 0.05; x < 1; x += 0.1) {
        M.shardAt(x, y, age, tab, 1.6, o);
        assert.equal(o.hit, 1, `covered at ${age}`);
        assert.equal(o.alpha, 1);
        if (Math.abs(o.qx - x) > 0.04 || Math.abs(o.qy - y) > 0.04) moved++;
      }
    }
    assert.equal(moved, 0, `no shard moved at ${age}`);
  }
  // the cracks spread from the impact over the beat, and are all over by its end
  assert.equal(M.crackAt(0), 0);
  assert.ok(M.crackAt(crackS) >= 1.2, 'the front passes the far corner');
  assert.ok(M.crackAt(crackS * 0.4) < M.crackAt(crackS * 0.8));
  assert.ok(M.crackGain(0) === 1 && M.crackGain(crackS + 0.7) === 0, 'bright cracks, then the rim only');
  // the dark gap behind: brief, up as the shards start, gone about a second later
  assert.equal(M.darkOf(0.1), 0);
  assert.ok(M.darkOf(crackS + 0.2) > 0.9);
  assert.equal(M.darkOf(crackS + 1.5), 0);
  // the fall: a shard that has begun to fall is still drawn (alpha 1) 40 % into its fall, and gone at its end
  let open = 0;
  let late = 0;
  const m0 = { fall: crackS + M.SHARD.delay };
  for (let y = 0.02; y < 1; y += 0.04) {
    for (let x = 0.02; x < 1; x += 0.04) {
      M.shardAt(x, y, m0.fall + 0.4 * fallS, tab, 1.6, o);
      if (!o.hit) open++;
      M.shardAt(x, y, m0.fall + fallS + 0.2, tab, 1.6, o);
      if (o.hit && o.alpha > 0.05) late++;
    }
  }
  assert.ok(open > 0, 'the frame opens up as the shards fall');
  assert.equal(late, 0, 'every shard is gone one fall after the last started');
  // a moment with a shatter is long enough for all of it
  assert.ok(crackS + M.SHARD.delay + fallS <= 3.4);
});

await ok('looks_gate_on_the_level_the_budget_and_the_kind', () => {
  const V = createV();
  const looks = M.createLooks();
  V.level = 1;
  V.moment.kind = 'shatter';
  V.moment.age = 1;
  V.moment.dur = 4;
  V.moment.k = 1;
  V.moment.seed = 77;
  M.looksOf(V, true, looks);
  assert.ok(looks.shatter > 0.9 && looks.on.shatter, 'full');
  assert.equal(looks.seed, 77);
  assert.ok(Math.abs(looks.prog - 0.25) < 1e-9);
  // the four heavy kinds obey the budget's vjfx as it was when they started (an empty V between puts
  // the latch back)
  const reset = () => M.looksOf(createV(), true, looks);
  reset();
  M.looksOf(V, false, looks);
  assert.equal(looks.shatter, 0);
  assert.equal(looks.on.shatter, false);
  for (const kind of ['planet', 'screens', 'wire']) {
    reset();
    V.moment.kind = kind;
    M.looksOf(V, false, looks);
    assert.equal(looks[kind], 0, `${kind} off with vjfx off`);
    reset();
    M.looksOf(V, true, looks);
    assert.ok(looks[kind] > 0, `${kind} on with vjfx`);
  }
  V.moment.kind = null;
  reset();
  V.warp.kind = 'streaks';
  V.warp.age = 1;
  V.warp.dur = 2;
  V.warp.switchAt = 1;
  V.warp.k = 1;
  M.looksOf(V, true, looks);
  assert.ok(looks.streaks > 0.9);
  M.looksOf(createV(), true, looks);
  M.looksOf(V, false, looks);
  assert.equal(looks.streaks, 0, 'a warp obeys vjfx too (frame-heavy)');
  assert.equal(looks.capture, false);
  // Still: nothing
  V.level = 0;
  M.looksOf(V, true, looks);
  for (const name of M.MOMENT_STRENGTHS) assert.equal(looks[name], 0, name);
  // other kinds (a hit's, the camera's) are not this stage's
  V.level = 1;
  V.warp.kind = 'flash';
  V.moment.kind = 'inverse';
  M.looksOf(V, true, looks);
  for (const name of M.MOMENT_STRENGTHS) assert.equal(looks[name], 0, name);
  // the strength is the VJ's k (Calm's half is the conductor's)
  V.moment.kind = 'wire';
  V.moment.age = 2;
  V.moment.dur = 4;
  V.moment.k = 0.5;
  M.looksOf(V, true, looks);
  assert.ok(Math.abs(looks.wire - 0.5) < 1e-9);
});

await ok('vjfx_is_latched_at_a_moments_start', () => {
  const V = createV();
  const looks = M.createLooks();
  V.level = 1;
  V.moment.kind = 'shatter';
  V.moment.dur = 4;
  V.moment.k = 1;
  V.moment.seed = 5;
  // started with vjfx on, shed mid-way: it runs to its end
  V.moment.age = 0;
  M.looksOf(V, true, looks);
  V.moment.age = 2;
  M.looksOf(V, false, looks);
  assert.ok(looks.shatter > 0.9, 'a running moment finishes when the rung sheds');
  assert.equal(looks.on.shatter, true);
  V.moment.age = 3.9;
  M.looksOf(V, false, looks);
  assert.ok(looks.shatter > 0 && looks.on.shatter);
  // started with vjfx off, the rung back mid-way: it draws nothing
  M.looksOf(createV(), true, looks);
  V.moment.age = 0.5;
  M.looksOf(V, false, looks);
  V.moment.age = 2;
  M.looksOf(V, true, looks);
  assert.equal(looks.shatter, 0, 'a moment started without vjfx draws nothing');
  assert.equal(looks.on.shatter, false);
  // a new one (another seed, or the age restarting) latches again
  V.moment.seed = 6;
  V.moment.age = 0.5;
  M.looksOf(V, true, looks);
  assert.ok(looks.shatter > 0);
  V.moment.age = 0.2;
  M.looksOf(V, false, looks);
  assert.equal(looks.shatter, 0, 'the age going back is a new moment');
  // a warp latches the same way, and a shed one keeps nothing
  const W = createV();
  W.level = 1;
  W.warp.kind = 'portal';
  W.warp.dur = 3;
  W.warp.switchAt = 1.5;
  W.warp.k = 1;
  W.warp.seed = 2;
  W.warp.age = 0.3;
  M.looksOf(W, true, looks);
  assert.equal(looks.capture, false, 'nothing to hold before the switch');
  W.warp.switched = true;
  W.warp.age = 2;
  M.looksOf(W, false, looks);
  assert.ok(looks.portal > 0.9, 'a warp started with vjfx runs to its end');
  M.looksOf(createV(), true, looks);
  W.warp.switched = false;
  W.warp.age = 0.3;
  M.looksOf(W, false, looks);
  assert.equal(looks.capture, false, 'no capture for a warp started without vjfx');
  W.warp.switched = true;
  W.warp.age = 2;
  M.looksOf(W, true, looks);
  assert.equal(looks.portal, 0);
});

await ok('envelopes_start_and_end_at_zero', () => {
  const V = createV();
  const looks = M.createLooks();
  V.level = 1;
  for (const [slot, kinds] of [['moment', ['shatter', 'planet', 'screens', 'wire']], ['warp', ['streaks', 'portal', 'fold']]]) {
    for (const kind of kinds) {
      for (const dur of [2, 3.5, 8]) {
        const x = V[slot];
        x.kind = kind;
        x.dur = dur;
        x.k = 1;
        x.seed = 5;
        x.switchAt = dur * 0.5;
        let peak = 0;
        for (let age = 0; age <= dur + 1e-9; age += dur / 200) {
          x.age = age;
          x.switched = age >= x.switchAt;
          M.looksOf(V, true, looks);
          if (looks[kind] > peak) peak = looks[kind];
          if (age === 0) assert.equal(looks[kind], 0, `${kind} starts at 0 (${dur} s)`);
        }
        x.age = dur;
        M.looksOf(V, true, looks);
        assert.equal(looks[kind], 0, `${kind} ends at 0 (${dur} s)`);
        assert.ok(peak > 0.9, `${kind} reaches its strength (${peak})`);
      }
      V[slot].kind = null;
    }
  }
});

await ok('a_warp_changes_the_world_at_the_peak', () => {
  const V = createV();
  const looks = M.createLooks();
  V.level = 1;
  V.warp.kind = 'streaks';
  V.warp.dur = 3;
  V.warp.switchAt = 1.5;
  V.warp.k = 1;
  let best = 0;
  let at = 0;
  for (let age = 0; age <= 3; age += 0.01) {
    V.warp.age = age;
    M.looksOf(V, true, looks);
    if (looks.streaks > best) { best = looks.streaks; at = age; }
  }
  assert.ok(Math.abs(at - 1.5) < 0.05, `the streaks peak at the switch (${at})`);
  // the ring and the page open after the switch: prog2 runs 0 to 1 from switchAt to the end
  V.warp.kind = 'portal';
  V.warp.switched = false;
  V.warp.age = 1.4;
  M.looksOf(V, true, looks);
  assert.equal(looks.portal, 0, 'before the switch the old world is live: nothing is drawn');
  assert.equal(looks.on.portal, true);
  assert.equal(looks.capture, false, 'and no held frame is taken up to the switch');
  V.warp.switched = true;
  V.warp.age = 1.5 + 0.75;
  M.looksOf(V, true, looks);
  assert.ok(looks.portal > 0.9);
  assert.ok(Math.abs(looks.prog2 - 0.5) < 1e-6);
  assert.equal(looks.capture, true, 'from the switch the old world is held');
});

await ok('the_stage_captures_the_held_frame_once_and_moves_its_uniforms', () => {
  const V = createV();
  const parts = fakeParts();
  let captures = 0;
  parts.held.capture = () => { captures++; };
  const stage = M.createMomentStage(parts);
  V.level = 1;
  V.moment.kind = 'shatter';
  V.moment.age = 0;
  V.moment.dur = 4;
  V.moment.k = 1;
  V.moment.seed = 9;
  stage.update(V, { budget: { vjfx: true } });
  stage.render({});
  stage.update(V, { budget: { vjfx: true } });
  stage.render({});
  assert.equal(captures, 1, 'a shatter takes its picture at the start, once');
  V.moment.age = 2;
  stage.update(V, { budget: { vjfx: true } });
  assert.ok(stage.strengths.shatter.value > 0.9);
  assert.ok(Math.abs(stage.params.prog.value - 0.5) < 1e-9);
  assert.equal(stage.params.seed.value, 9);
  // a portal takes one picture, on the edge of its switch, and none before or after
  V.moment.kind = null;
  V.warp.kind = 'portal';
  V.warp.age = 0.5;
  V.warp.dur = 3;
  V.warp.switchAt = 1.5;
  V.warp.k = 1;
  V.warp.switched = false;
  captures = 0;
  for (let i = 0; i < 3; i++) { stage.update(V, {}); stage.render({}); }
  assert.equal(captures, 0, 'no picture before the switch');
  V.warp.switched = true;
  V.warp.age = 1.6;
  for (let i = 0; i < 3; i++) { stage.update(V, {}); stage.render({}); }
  assert.equal(captures, 1, 'one picture on the switched edge, none after it');
  // a fold the same
  V.warp.kind = 'fold';
  V.warp.switched = false;
  V.warp.age = 0.2;
  stage.update(V, {});
  V.warp.kind = null;
  stage.update(V, {});
  V.warp.kind = 'fold';
  captures = 0;
  for (let i = 0; i < 3; i++) { stage.update(V, {}); stage.render({}); }
  assert.equal(captures, 0);
  V.warp.switched = true;
  for (let i = 0; i < 3; i++) { stage.update(V, {}); stage.render({}); }
  assert.equal(captures, 1, 'a fold holds the old world once too');
  // the vjfx rung takes a shatter away before it captures
  V.warp.kind = null;
  V.moment.kind = 'shatter';
  V.moment.age = 0;
  captures = 0;
  const off = M.createMomentStage(parts);
  off.update(V, { budget: { vjfx: false } });
  off.render({});
  assert.equal(captures, 0);
  for (const uniform of Object.values(off.strengths)) assert.equal(uniform.value, 0);
  // a neutral V puts everything back
  const neutral = createV();
  stage.update(neutral, {});
  for (const uniform of Object.values(stage.strengths)) assert.equal(uniform.value, 0);
});

await ok('no_capture_while_a_drift_runs', () => {
  const V = createV();
  const parts = fakeParts();
  let captures = 0;
  parts.held.capture = () => { captures++; };
  const stage = M.createMomentStage(parts);
  V.level = 1;
  V.drift.on = true;
  V.moment.kind = 'shatter';
  V.moment.age = 0;
  V.moment.dur = 4;
  V.moment.k = 1;
  stage.update(V, { budget: { vjfx: true } });
  stage.render({});
  assert.equal(captures, 0, 'a shatter takes no picture over a drift');
  assert.equal(stage.params.held.value, 0);
  V.moment.kind = null;
  V.warp.kind = 'portal';
  V.warp.age = 0.5;
  V.warp.dur = 3;
  V.warp.switchAt = 1.5;
  V.warp.k = 1;
  V.warp.switched = true;
  for (let i = 0; i < 3; i++) { stage.update(V, {}); stage.render({}); }
  assert.equal(captures, 0, 'a portal holds no picture over a drift');
  V.drift.on = false;
  stage.update(V, {});
  stage.render({});
  assert.equal(captures, 0, 'and none once it is over: the edge has gone by');
});

await ok('a_capture_before_the_first_draw_copies_nothing', () => {
  const V = createV();
  const parts = fakeParts();
  parts.uniforms = { exposure: { value: 0.7 } };
  let ready = false;
  let captures = 0;
  parts.held.capture = () => { captures++; return ready ? true : false; };
  const stage = M.createMomentStage(parts);
  V.level = 1;
  V.moment.kind = 'shatter';
  V.moment.age = 0;
  V.moment.dur = 4;
  V.moment.k = 1;
  stage.update(V, { budget: { vjfx: true } });
  stage.render({});
  assert.equal(captures, 1, 'it asked');
  assert.equal(stage.params.held.value, 0, 'no held picture: the shards show nothing of an empty target');
  assert.equal(stage.params.heldExp.value, 1, 'and no exposure was taken for it');
  ready = true;
  stage.update(V, { budget: { vjfx: true } });
  stage.render({});
  assert.equal(captures, 2, 'it asks again at the next render');
  assert.equal(stage.params.held.value, 1);
  assert.equal(stage.params.heldExp.value, 0.7);
  stage.update(V, { budget: { vjfx: true } });
  stage.render({});
  assert.equal(captures, 2, 'and takes the picture once');
});

await ok('the_stage_allocates_nothing_per_frame', () => {
  const V = createV();
  const parts = fakeParts();
  parts.held.capture = () => {};
  const stage = M.createMomentStage(parts);
  V.level = 1;
  V.moment.kind = 'planet';
  V.moment.dur = 4;
  V.moment.k = 1;
  const params = Object.values(stage.params);
  const before = JSON.stringify(Object.keys(stage));
  for (let i = 0; i < 50; i++) {
    V.moment.age = i * 0.05;
    stage.update(V, { budget: { vjfx: true } });
    stage.render({});
  }
  assert.equal(JSON.stringify(Object.keys(stage)), before);
  assert.deepEqual(Object.values(stage.params), params, 'the same uniforms');
  const { looksOf } = M;
  const looks = M.createLooks();
  assert.equal(looksOf(V, true, looks), looks, 'looksOf fills the object it is given');
});

await ok('streak_rays_thin_out_as_the_pull_lets_go_in_the_shader', () => {
  // around a ring the rays are the part of the light that changes with the angle (the wash is the same all
  // round): they get fewer (a stronger one's threshold rises) and narrower as the pull falls, and stay
  const { parts } = evalParts();
  const stage = M.createMomentStage(parts);
  stage.params.seed.value = 5;
  const N = 1440;
  const rays = (k) => {
    stage.strengths.streaks.value = k;
    const lit = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * 2 * Math.PI;
      here(0.5 + (0.25 * Math.cos(a)) / 1.6, 0.5 + 0.25 * Math.sin(a));
      lit.push(stage.color(mk([0.1, 0.1, 0.1]), mk([0.5, 0.5])).c[0] / k);
    }
    const floor = Math.min(...lit);
    const on = lit.map((v) => v > floor + 1e-3);
    // a ray's width: the samples above half its own peak
    let count = 0;
    let widths = 0;
    const start = on.findIndex((v, i) => v && !on[(i + N - 1) % N]);
    for (let j = 0; j < N; j++) {
      const i = (start + j) % N;
      if (!on[i] || on[(i + N - 1) % N]) continue;
      count++;
      const run = [];
      for (let m = i; on[m % N] && run.length < N; m++) run.push(lit[m % N] - floor);
      const peak = Math.max(...run);
      widths += run.filter((v) => v > peak / 2).length;
    }
    return { count, width: widths / Math.max(count, 1) };
  };
  const r = [1, 0.7, 0.4, 0.15].map(rays);
  for (let i = 1; i < r.length; i++) {
    assert.ok(r[i].count < r[i - 1].count, `fewer rays as the pull falls: ${JSON.stringify(r)}`);
    assert.ok(r[i].width < 0.95 * r[i - 1].width, `narrower rays as the pull falls: ${JSON.stringify(r)}`);
  }
  assert.ok(r[3].count > 0, 'the rays are not cut off');
});

await ok('streak_rays_thin_out_and_a_bullet_drains_while_it_holds', () => {
  const V = createV();
  const looks = M.createLooks();
  V.level = 1;
  V.warp.kind = 'streaks'; V.warp.dur = 3; V.warp.switchAt = 1; V.warp.k = 1;
  const at = (age) => { V.warp.age = age; M.looksOf(V, true, looks); return looks.streaks; };
  assert.equal(at(1), 1);
  assert.ok(at(2) > 0.4 && at(2) < 0.6, 'half way out is about half');
  assert.ok(at(2.9) > 0, 'the pull is not cut off');
  assert.equal(at(0), 0);
  // a bullet: a slight drain while time is held, none at its ends, none at Still
  const B = createV();
  B.level = 1;
  B.moment.kind = 'bullet'; B.moment.dur = 4; B.moment.k = 1; B.moment.seed = 1;
  B.moment.age = 2;
  M.looksOf(B, true, looks);
  assert.ok(looks.bullet > 0.3 && looks.bullet <= M.BULLET_DRAIN + 1e-9, `drain ${looks.bullet}`);
  B.moment.age = 0;
  M.looksOf(B, true, looks);
  assert.equal(looks.bullet, 0);
  B.moment.age = 2; B.moment.k = 0.5;
  M.looksOf(B, true, looks);
  assert.ok(Math.abs(looks.bullet - 0.5 * M.BULLET_DRAIN) < 1e-9, 'Calm halves it once');
  B.level = 0;
  M.looksOf(B, true, looks);
  assert.equal(looks.bullet, 0);
  // the wire is a pass of its own: depth edges 2-3 px wide, coloured by depth, contours of height
  assert.ok(M.wireNear(2) > M.wireNear(60), 'near is brighter than far');
  assert.ok(M.CONTOUR.step > 0);
});

console.log(`voidgarden-moments.mjs: ${n} passed`);
