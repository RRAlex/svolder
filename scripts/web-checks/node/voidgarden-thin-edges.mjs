/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's thin-feature edges (themes/voidgarden/tsl/atmo/edge.js and the shaders that use it:
// the rain in tsl/atmosphere.js, the dust and flakes in tsl/atmo/fall.js, the lasers in layers/beacons.js, the grid's
// lines in tsl/grid.js, the data world's room and window in tsl/data.js). Two kinds of case. The numeric ones run the
// edge maths on numbers (a stand-in for TSL, as voidgarden-moments.mjs does) and read widths and light: a line's width
// at half its peak is at least 1.5 px at every distance, the light it gives varies by at most 10 % as it moves by
// fractions of a pixel, and it is the unwidened line's light (the numbers are printed). The graph cases build the real
// shader graphs with the real vendored nodes and read their node trees: a thin feature carries its pixel footprint (the
// target's size and the projection) and an edge carries `fwidth`. Run: node voidgarden-thin-edges.mjs [part of a case's name].
// `VG_WEB=<web dir>/themes/voidgarden/` runs it against another tree (the base, to see the cases red).
import assert from 'node:assert/strict';

const WEB = process.env.VG_WEB ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const base = WEB.endsWith('/') ? WEB : `${WEB}/`;
const load = (f) => import(base.startsWith('/') ? `file://${base}${f}` : `${base}${f}`);
const T = await load('vendor/three.webgpu.js');
const S = await load('vendor/three.tsl.js');
const { createLib } = await load('tsl/lib.js');
const lib = createLib(T, S, 'webgl2');
const u = { time: S.uniform(0), fade: S.uniform(1), colA: S.uniform(new T.Vector3(1, 0.5, 0.2)), colB: S.uniform(new T.Vector3(0.2, 0.5, 1)), bass: S.uniform(0) };
const ctx = { T, S, lib, u };

let n = 0;
const only = process.argv[2];
const ok = async (name, fn) => {
  if (only && !name.includes(only)) return;
  await fn();
  n++;
  console.log('ok', name);
};

/** The kinds of node reachable from `node`, as `Class:method` strings. */
function kinds(node) {
  const out = new Set();
  node.traverse((x) => out.add(`${x.constructor.name}:${x.method ?? x.scope ?? x.op ?? ''}`));
  return out;
}
const has = (node, kind) => kinds(node).has(kind);

// ---- the edge maths on numbers: a node is a list of numbers, an operator works on them one by one ----
class Val {
  constructor(c) { this.c = c; }
  get x() { return mk([this.c[0]]); }
  get y() { return mk([this.c[1]]); }
  get z() { return mk([this.c[2]]); }
  add(b) { return zip((p, q) => p + q, this, b); }
  sub(b) { return zip((p, q) => p - q, this, b); }
  mul(b) { return zip((p, q) => p * q, this, b); }
  div(b) { return zip((p, q) => p / q, this, b); }
  negate() { return zip((p) => -p, this); }
}
const mk = (c) => new Proxy(new Val(c), { get: (t, k, r) => (k in t || typeof k === 'symbol' ? Reflect.get(t, k, r) : undefined) });
const cs = (a) => (typeof a === 'number' ? [a] : a.c);
const zip = (fn, ...args) => {
  const l = args.map(cs);
  const len = Math.max(...l.map((c) => c.length));
  return mk(Array.from({ length: len }, (_, i) => fn(...l.map((c) => c[c.length === 1 ? 0 : i]))));
};
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
let FW = 1; // what `fwidth` answers: the distance one pixel spans in the coordinate under test
const N = {
  float: (a) => zip((p) => p, a),
  vec2: (...a) => mk(a.flatMap(cs)), vec3: (...a) => mk(a.flatMap(cs)),
  max: (a, b) => zip(Math.max, a, b), min: (a, b) => zip(Math.min, a, b),
  clamp: (a, lo, hi) => zip((p, l, h) => Math.min(h, Math.max(l, p)), a, lo, hi),
  abs: (a) => zip(Math.abs, a), sqrt: (a) => zip(Math.sqrt, a), fract: (a) => zip((p) => p - Math.floor(p), a),
  mix: (a, b, t) => zip((p, q, r) => p + (q - p) * r, a, b, t),
  smoothstep: (a, b, x) => zip(sstep, a, b, x),
  fwidth: () => mk([FW]),
  varying: (v) => v,
};
const v = (x) => mk([x]);
const val = (node) => node.c[0];
const edge = await load('tsl/atmo/edge.js');
const { MIN_PX } = edge;
const gridMod = await load('tsl/grid.js');

/** The light of a line at `x` (pixels from its centre, the quad `quad` pixels wide) as a function of x. */
const across = (shape, bell) => (x) => (Math.abs(x) > shape.quad / 2 ? 0
  : val(edge.lineLight(N, mk(shape.v), v(x / shape.quad + 0.5), bell)));
/** A streak line at one pixel's size `px`: the numbers its vertices hand the fragment. */
function streak(half, px, bell) {
  const line = edge.streakLine(N, v(half), v(px), bell);
  return { quad: val(line.quad) / px, v: line.shape.c };
}
/** Width at half the peak, and the largest and smallest light of the line's pixel-centre samples as it moves a pixel. */
function measure(light, quad) {
  let peak = 0;
  for (let x = -quad / 2; x <= quad / 2; x += 0.01) peak = Math.max(peak, light(x));
  let lo = Infinity;
  let hi = -Infinity;
  for (let x = -quad / 2; x <= quad / 2; x += 0.005) if (light(x) >= peak / 2) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
  let sMin = Infinity;
  let sMax = 0;
  for (let o = 0; o < 1; o += 0.05) {
    let sum = 0;
    for (let i = -Math.ceil(quad); i <= Math.ceil(quad); i++) sum += light(i + o);
    sMin = Math.min(sMin, sum);
    sMax = Math.max(sMax, sum);
  }
  return { half: hi - lo, sMin, sMax, peak };
}
const WIDTHS = [0.004, 0.016, 0.05, 0.2]; // world widths a streak or beam has
const PIXELS = [0.0005, 0.002, 0.008, 0.03, 0.1, 0.4]; // what one pixel spans: near to very far

for (const [name, bell, halfOf] of [['rain', false, (w) => w / 2], ['dust_and_lasers', true, (w) => w / 3]]) {
  await ok(`${name}_are_at_least_1_5_px_wide_at_half_their_peak_and_their_light_holds_as_they_move`, async () => {
    const rows = [];
    for (const w of WIDTHS) {
      for (const px of PIXELS) {
        const s = streak(halfOf(w), px, bell);
        const m = measure(across(s, bell), s.quad);
        const baseLight = bell ? halfOf(w) / px : w / px; // the unwidened line's sum across, in pixels
        const swing = m.sMax / m.sMin;
        rows.push(`w ${w} px ${px}: half-peak width ${m.half.toFixed(2)} px, light ${m.sMin.toFixed(3)}..${m.sMax.toFixed(3)} (base ${baseLight.toFixed(3)}), swing ${swing.toFixed(3)}x`);
        assert.ok(m.half >= MIN_PX - 0.03, `${name} ${w}/${px}: width at half peak ${m.half.toFixed(2)} px, want >= ${MIN_PX}`);
        assert.ok(swing <= 1.1, `${name} ${w}/${px}: light swings ${swing.toFixed(3)}x as it moves by fractions of a pixel`);
        assert.ok(Math.abs(m.sMin / baseLight - 1) <= 0.1 && Math.abs(m.sMax / baseLight - 1) <= 0.1,
          `${name} ${w}/${px}: light ${m.sMin.toFixed(3)}..${m.sMax.toFixed(3)} against the unwidened line's ${baseLight.toFixed(3)}`);
      }
    }
    console.log(rows.join('\n'));
  });
}

await ok('a_beam_with_its_ends_at_two_depths_keeps_the_unwidened_lights_along_it', async () => {
  // 0.46.0 2.4 fix 2: the width goes to the fragment in world units and is divided by the fragment's own pixel size; the
  // vertices' varyings are interpolated in t (exact in perspective), the pixel's size is linear in depth, so linear in t too
  const k = 0.001; // one pixel at depth z is k * z world units
  const rows = [];
  for (const [z0, z1, half] of [[110, 2, 0.03], [2, 110, 0.03], [4, 8, 0.03], [30, 3, 0.1]]) {
    const ends = [z0, z1].map((z) => edge.streakLine(N, v(half), v(k * z), true));
    for (const t of [0.05, 0.15, 0.25, 0.4, 0.5, 0.75]) {
      const lerp = (a, b) => a + (b - a) * t;
      const shape = mk(ends[0].shape.c.map((c, i) => lerp(c, ends[1].shape.c[i])));
      const quadWorld = lerp(val(ends[0].quad), val(ends[1].quad));
      const px = k * lerp(z0, z1);
      const quadPx = quadWorld / px;
      let lo = Infinity;
      let hi = 0;
      for (let o = 0; o < 1; o += 0.05) {
        let sum = 0;
        for (let i = -Math.ceil(quadPx); i <= Math.ceil(quadPx); i++) {
          const x = i + o;
          if (Math.abs(x) <= quadPx / 2) sum += val(edge.lineLight(N, shape, v(x / quadPx + 0.5), true));
        }
        lo = Math.min(lo, sum);
        hi = Math.max(hi, sum);
      }
      const base = half / px;
      rows.push(`ends ${z0}..${z1} deep, t ${t}: light ${lo.toFixed(3)}..${hi.toFixed(3)} of the unwidened line's ${base.toFixed(3)} (${(hi / base).toFixed(3)}x)`);
      assert.ok(lo / base >= 0.95 && hi / base <= 1.05, `beam ${z0}..${z1} at t ${t}: light ${(lo / base).toFixed(3)}..${(hi / base).toFixed(3)}x the unwidened line's`);
    }
  }
  console.log(rows.join('\n'));
});

await ok('a_beam_with_an_end_behind_the_camera_fades_out_across_and_is_not_cut_by_its_quad', async () => {
  // a sweeping lighthouse beam (0.4 to 9 wide over 90 units, its core a third of that) that passes the camera: the pixel's size is
  // negative at the end behind it, and the quad there was narrower than the core, so the light stopped at a hard straight edge
  const k = 0.001;
  const rows = [];
  for (const [z0, z1, half0, half1, bell] of [
    [60, -30, 0.4 / 3, 3, true], [10, -80, 0.4 / 3, 3, true], [-20, 70, 0.4 / 3, 3, true], [85, -5, 0.4 / 3, 3, true], [3, -0.6, 0.004, 0.004, false],
  ]) {
    const ends = [[z0, half0], [z1, half1]].map(([z, half]) => edge.streakLine(N, v(half), v(k * z), bell));
    for (const [i, e] of ends.entries()) assert.ok(val(e.quad) >= 2 * [half0, half1][i], `end ${i} at ${[z0, z1][i]}: the quad ${val(e.quad).toFixed(3)} holds the line's ${(2 * [half0, half1][i]).toFixed(3)}`);
    for (let t = 0; t <= 1; t += 0.02) {
      const lerp = (a, b) => a + (b - a) * t;
      if (lerp(z0, z1) < 0.05) continue; // behind the near plane: nothing is drawn
      const shape = mk(ends[0].shape.c.map((c, i) => lerp(c, ends[1].shape.c[i])));
      const peak = val(edge.lineLight(N, shape, v(0.5), bell));
      for (const u of [0, 1]) {
        const rim = val(edge.lineLight(N, shape, v(u), bell));
        assert.ok(rim <= peak * 0.02, `ends ${z0}..${z1}, t ${t.toFixed(2)}: ${(rim / peak).toFixed(3)} of the peak's light stands at the quad's edge`);
      }
    }
    rows.push(`ends ${z0}..${z1}: quads ${ends.map((e) => val(e.quad).toFixed(3)).join(' and ')}`);
  }
  console.log(rows.join('\n'));
});

await ok('rain_keeps_its_light_per_streak_head_and_tail_fades_included', async () => {
  // a streak's light is the colour's fade along it times the line's coverage along it; compare it, over the streak's whole
  // length (a streak `s` times longer is `s` times the length), to the base's 1 - 0.85 along
  const rows = [];
  const baseTotal = 0.575;
  for (const s of [1, 1.2, 1 + edge.STRETCH.gain]) {
    let tip = 0;
    let worst = 1;
    for (let i = 0; i < 1000; i++) {
      const a = (i + 0.5) / 1000;
      const f = val(edge.streakAlong(N, v(a)));
      tip += s * val(edge.streakTail(N, v(a), v(s))) * f;
      if (a > 0.1 && a < 0.8 / s) worst = Math.min(worst, f);
    }
    tip /= 1000;
    rows.push(`stretch ${s}: total light along a streak, base ${baseTotal.toFixed(4)}, tip ${tip.toFixed(4)} (${(tip / baseTotal).toFixed(3)}x); lowest fade over its middle ${worst.toFixed(3)}`);
    assert.ok(tip / baseTotal >= 0.9 && tip / baseTotal <= 1.15, `stretch ${s}: ${(tip / baseTotal).toFixed(3)}x the base's light`);
    assert.equal(worst, 1, 'the middle of the streak is not faded');
  }
  // the head's first 1 / s of the streak is the base's own fade, at every stretch
  for (const s of [1, 1.4]) for (const a of [0.1, 0.3, 0.5]) {
    const d = a / s;
    assert.ok(Math.abs(val(edge.streakTail(N, v(d), v(s))) - (1 - 0.85 * a)) < 1e-9, `stretch ${s}: the fade at ${a} of the base's length is the base's`);
  }
  // the near and the far streak: per pixel row (across) the light is the unwidened one's (the case above), so here the rows
  for (const [w, px] of [[0.016 * 1.25, 0.003], [0.016 * 0.75, 0.04]]) {
    const s = streak(w / 2, px, false);
    const m = measure(across(s, false), s.quad);
    rows.push(`w ${w} px ${px}: light per pixel row base ${(w / px).toFixed(3)}, tip ${m.sMin.toFixed(3)}..${m.sMax.toFixed(3)}`);
    assert.ok(Math.abs(m.sMin / (w / px) - 1) <= 0.1 && Math.abs(m.sMax / (w / px) - 1) <= 0.1);
  }
  console.log(rows.join('\n'));
});

await ok('rain_streaks_are_longer_the_faster_they_move_on_the_screen_and_brighter_at_the_head', async () => {
  const proj = { x: 1.732, y: 1.732 };
  const speedAt = (z) => val(edge.screenSpeed(N, mk([0.5, 0.2, -z]), mk([2.4, -24, 0]), proj, 16 / 9));
  const near = speedAt(3);
  const mid = speedAt(10);
  const far = speedAt(40);
  const lens = [near, mid, far].map((s) => val(edge.stretchOf(N, v(s))));
  console.log(`screen speed (screen heights/s) near ${near.toFixed(2)} mid ${mid.toFixed(2)} far ${far.toFixed(2)}; length x ${lens.map((x) => x.toFixed(3)).join(' ')}`);
  assert.ok(near > mid && mid > far, 'a nearer drop moves faster on the screen');
  assert.ok(lens[0] > lens[1] && lens[1] > lens[2], 'and is the longer streak');
  assert.ok(lens[2] >= 1 && lens[0] <= 1 + edge.STRETCH.gain + 1e-9, `stretch within 1..${1 + edge.STRETCH.gain}`);
  assert.equal(speedAt(3), near, 'a function of position and velocity alone: the same at the same time');
  const light = (a) => (1 - 0.85 * a) * val(edge.streakAlong(N, v(a)));
  assert.ok(light(0.1) > light(0.5) && light(0.5) > light(0.95), 'the head is brighter than the tail');
  const { rainMesh } = await load('tsl/atmosphere.js');
  const { mesh } = rainMesh(ctx, { count: 4 });
  assert.ok(has(mesh.material.positionNode, 'MathNode:sqrt'), 'the quad is lengthened by the speed on the screen');
});

await ok('grid_lines_are_1_5_px_at_half_their_peak_and_their_light_holds_as_they_move', async () => {
  const rows = [];
  for (const fw of [0.01, 0.03, 0.08, 0.2, 0.5, 1.2]) {
    for (const width of [0.03, 0.08]) {
      FW = fw;
      // a lattice coordinate `a` = pixel * fw; a line at every whole number
      const line = (xpx) => val(gridMod.gridLines(N, v(xpx * fw), v(width)));
      const quad = 1 / fw; // one cell (pixels): the half-peak search must not reach the next line
      let peak = 0;
      for (let x = -quad / 2; x <= quad / 2; x += 0.01) peak = Math.max(peak, line(x));
      let lo = Infinity;
      let hi = -Infinity;
      for (let x = -quad / 2; x <= quad / 2; x += 0.01) if (line(x) >= peak / 2) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
      let sMin = Infinity;
      let sMax = 0;
      for (let o = 0; o < 1; o += 0.05) {
        let sum = 0;
        const n = Math.round(40 / fw) + 40; // many whole cells
        for (let i = -n; i < n; i++) sum += line(i + o);
        sMin = Math.min(sMin, sum);
        sMax = Math.max(sMax, sum);
      }
      const dense = fw >= 0.5;
      rows.push(`fw ${fw} width ${width}: half-peak width ${(hi - lo).toFixed(2)} px, swing ${(sMax / sMin).toFixed(3)}x${dense ? ' (dense: the average)' : ''}`);
      if (!dense) assert.ok(hi - lo >= MIN_PX - 0.03, `grid fw ${fw} width ${width}: ${(hi - lo).toFixed(2)} px at half peak`);
      // a cell under three pixels is the fade's: lines closer than that overlap, so only the sparse lattice holds the 10 %
      assert.ok(sMax / sMin <= (dense ? 1.15 : 1.1), `grid fw ${fw} width ${width}: light swings ${(sMax / sMin).toFixed(3)}x`);
    }
  }
  FW = 1;
  console.log(rows.join('\n'));
});

await ok('glyph_edges_ramp_over_at_least_1_5_times_the_fields_change_in_a_pixel', async () => {
  for (const fw of [0.005, 0.03, 0.1, 0.3]) {
    for (const half of [0.04, 0.1]) {
      const at = (d) => val(edge.rampEdge(N, v(d), v(0.5), v(half), v(fw)));
      assert.ok(at(0.5 - 0.74 * fw) > 0, `fw ${fw} half ${half}: the ramp starts at least 0.75 fw below the middle`);
      assert.ok(at(0.5 + 0.74 * fw) < 1, `fw ${fw} half ${half}: and ends at least 0.75 fw above`);
      let last = -1;
      for (let d = 0; d <= 1; d += 0.01) { const y = at(d); assert.ok(y >= last - 1e-12); last = y; }
    }
  }
});

await ok('rain_is_drawn_at_least_a_pixel_and_a_half_across_from_the_target_size', async () => {
  const { rainMesh } = await load('tsl/atmosphere.js');
  const { mesh } = rainMesh(ctx, { count: 4 });
  assert.ok(has(mesh.material.positionNode, 'ScreenNode:size'), 'the quad width reads the target size (a pixel at its depth)');
  assert.ok(has(mesh.material.positionNode, 'MathNode:max'), 'and is raised to the pixel minimum');
  assert.ok(has(mesh.material.colorNode, 'VaryingNode:'), 'the light it gave up is carried as a varying');
});

await ok('rain_has_a_soft_profile_across_and_a_head_and_tail_falloff', async () => {
  const { rainMesh } = await load('tsl/atmosphere.js');
  const { mesh } = rainMesh(ctx, { count: 4 });
  const k = kinds(mesh.material.colorNode);
  assert.ok(k.has('MathNode:smoothstep'), 'smoothstep profile and falloff in the colour');
  assert.ok(k.has('MathNode:abs'), 'the distance from the streak axis (uv.x)');
});

await ok('dust_and_flakes_keep_the_pixel_minimum_and_a_soft_edge_across_a_streak', async () => {
  const { dustMesh, flakeMesh } = await load('tsl/atmo/fall.js');
  for (const make of [dustMesh, flakeMesh]) {
    const { mesh } = make(ctx, { count: 4 });
    assert.ok(has(mesh.material.vertexNode, 'ScreenNode:size'), `${make.name}: size raised to a pixel and a half at its depth`);
    assert.ok(has(mesh.material.colorNode, 'VaryingNode:'), `${make.name}: dimmed by what it lost`);
  }
});

await ok('grid_lines_have_an_analytic_one_pixel_edge_and_give_way_to_their_average_when_dense', async () => {
  const { gridLines } = await load('tsl/grid.js');
  const node = gridLines(S, S.float(S.positionWorld.x), S.float(0.05));
  assert.ok(has(node, 'MathNode:fwidth'), 'fwidth of the lattice coordinate');
  assert.ok(has(node, 'MathNode:mix') || has(node, 'MathNode:smoothstep'), 'the dense-lattice fade');
});

await ok('the_data_worlds_room_and_window_edges_are_analytic', async () => {
  const { roomMaterial, windowMaterial } = await load('tsl/data.js');
  const atlas = new T.DataTexture(new Uint8Array(4), 1, 1);
  const c = { ...ctx, atlas, lib: { ...lib, finish: (x) => x } };
  for (const make of [roomMaterial, windowMaterial]) {
    const m = make(c);
    assert.ok(has(m.colorNode, 'MathNode:fwidth'), `${make.name}: fwidth on its frame and grid edges`);
  }
});

await ok('the_helper_numbers_are_the_documented_ones', async () => {
  assert.equal(MIN_PX, 1.5);
  assert.deepEqual({ ...edge.STRETCH }, { gain: 0.4, from: 0.5, to: 4 });
  assert.deepEqual({ ...edge.ENDS }, { head: 0.04, tail: 0.12 });
});

await ok('the_lasers_circuits_and_angle_edges_are_analytic', async () => {
  const { circuits } = await load('tsl/data.js');
  const uvw = { U: { cell: S.float(1), flow: S.float(0) }, p: S.vec2(S.positionWorld.x, S.positionWorld.z) };
  const node = circuits(ctx, uvw);
  let widths = 0;
  node.traverse((x) => { if (x.method === 'fwidth') widths++; });
  assert.ok(widths >= 2, `circuits: a width from each axis of the cell (${widths} fwidth nodes)`);
  const wrap = edge.wrapWidth(S, S.atan(S.positionWorld.z, S.positionWorld.x).div(Math.PI * 2).mul(48), 48);
  assert.ok(has(wrap, 'MathNode:min') && has(wrap, 'MathNode:fract'), 'the wrap of an angle has no spike in its width');
});

console.log(`${n} cases`);
