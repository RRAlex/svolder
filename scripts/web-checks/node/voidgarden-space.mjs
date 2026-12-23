/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's space objects and physics (0.43.0 task 3.6): the black hole's lens against the
// weak-field formula and the geodesic the shader integrates, the eclipse's contact geometry and the sequence's
// phases, the comet's tail away from the sun, the meteor's burn, the planet's ring shadow, and the space module
// drawing each kind through the plan. Each case names what it guards and fails on the base (no space-physics.js,
// no tsl/blackhole.js, a stub module).
// Run: node voidgarden-space.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scanModule } from './fixtures/alloc-scan.mjs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const T = await import(`${WEB}vendor/three.webgpu.js`);
const S = await import(`${WEB}vendor/three.tsl.js`);
const PHYS = await import(`${WEB}layers/objects/space-physics.js`);
const BH = await import(`${WEB}tsl/blackhole.js`);
const SPACE = await import(`${WEB}layers/objects/space.js`);
const PLAN = await import(`${WEB}layers/objects-plan.js`);
const { createLib } = await import(`${WEB}tsl/lib.js`);
const { debugOf } = await import(`${WEB}debug.js`);
const src = (f) => readFileSync(new URL(`${WEB}${f}`, import.meta.url), 'utf8');

let n = 0;
let failed = 0;
const ok = (name, fn) => {
  try {
    fn();
    n++;
    console.log('ok', name);
  } catch (e) {
    failed++;
    console.log('FAIL', name, '-', String(e.message).split('\n')[0]);
  }
};
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);

// ---- the black hole's physics

/** The exact Schwarzschild bend (rs = 1) by quadrature, independent of the module: the turning point `u0` of
 * (du/dpsi)^2 = 1/b^2 - u^2 + u^3 by bisection, then 2 int_0^u0 du / sqrt(...) - pi with u = u0 (1 - t^2). */
const exactBend = (b) => {
  const f = (u) => 1 / (b * b) - u * u + u * u * u;
  let lo = 0;
  let hi = 2 / 3;
  for (let i = 0; i < 200; i++) {
    const m = (lo + hi) / 2;
    if (f(m) > 0) lo = m; else hi = m;
  }
  const N = 100000;
  let sum = 0;
  for (let i = 0; i < N; i++) {
    const t = (i + 0.5) / N;
    sum += (2 * lo * t) / Math.sqrt(f(lo * (1 - t * t))) / N;
  }
  return 2 * sum - Math.PI;
};

ok('the_lens_deflection_is_the_exact_schwarzschild_bend_not_its_own_formula', () => {
  for (const b of [6, 7.5, 10, 16, 24, 40, 80]) {
    const want = exactBend(b);
    assert.ok(Math.abs(BH.deflection(b) / want - 1) < 0.05, `b ${b} rs: ${BH.deflection(b)} vs exact ${want}`);
  }
  // the weak-field 2 rs / b is loose where the remap used to act (30 % low at 5 rs, 15 % at 10 rs)
  assert.ok(exactBend(5) > (2 / 5) * 1.4 && exactBend(10) > (2 / 10) * 1.15, 'the plain 2 rs / b is short of the exact bend');
  // and it is the limit far out; rs scales the radius
  near(BH.deflection(400) * 400 / 2, 1, 0.01, 'the limit 2 rs / b');
  near(BH.deflection(40, 4), BH.deflection(10), 1e-12, 'only b / rs matters');
});

ok('the_geodesic_the_shader_integrates_has_the_shadow_at_1_5_root_3_rs_and_the_exact_bend', () => {
  const bc = 1.5 * Math.sqrt(3);
  assert.equal(BH.RS_CRIT, bc);
  assert.ok(BH.traceRay(bc * 0.97).captured, 'inside the shadow it falls in');
  assert.ok(!BH.traceRay(bc * 1.03).captured, 'just outside it escapes');
  let edge = 0;
  for (let b = 2.2; b < 3.4; b += 0.005) if (!BH.traceRay(b).captured) { edge = b; break; }
  near(edge, bc, 0.03 * bc, 'the shadow edge of the integration');
  for (const b of [4.5, 6, 10, 20, 40]) {
    const r = BH.traceRay(b);
    assert.ok(Math.abs(r.deflection / exactBend(b) - 1) < 0.03, `b ${b}: ${r.deflection} vs exact ${exactBend(b)}`);
  }
  let last = Infinity;
  for (let b = 2.8; b < 60; b *= 1.1) {
    const d = BH.traceRay(b).deflection;
    assert.ok(d < last, 'the bend falls with the impact parameter');
    last = d;
  }
});

ok('the_hole_table_is_the_integrators_ray_and_a_pixel_reads_a_few_lookups_not_a_loop', () => {
  const tab = BH.buildTable(T);
  const half = (v) => T.DataUtils.fromHalfFloat(v);
  assert.equal(tab.rays.length, tab.W * tab.H * 4);
  for (const b of [3.4, 5, 9, 14]) {
    const col = Math.round((b / tab.bMax) * (tab.W - 1));
    const bq = (col / (tab.W - 1)) * tab.bMax;
    const ray = BH.traceRay(bq);
    const meta = half(tab.meta[col * 4]);
    near(meta, ray.captured ? 0 : ray.psi, 0.01, `b ${bq}: the table's end angle`);
    // the ray's u at a step
    const path = new Float32Array(2 * (BH.GEO.steps + 1));
    BH.traceRay(bq, path);
    for (const j of [10, 30, 60]) {
      const u = half(tab.rays[(j * tab.W + col) * 4]);
      near(u, path[2 * j] > 0 ? path[2 * j] : (ray.captured ? 1 : 0), 2e-3 + 1e-3 * path[2 * j], `b ${bq} step ${j}`);
    }
  }
  // the shader holds no per-pixel loop of the integrator
  const text = src('tsl/blackhole.js');
  assert.doesNotMatch(text, /Loop\(GEO\.steps/);
  assert.match(text, /textureLevel\(/);
});

ok('the_lens_remap_pulls_the_far_picture_by_the_lens_equation_and_leaves_the_holes_own_draw_alone', () => {
  const R = 0.05;
  // far out the picture is where it was; inside the quad (KEEP_IN, the reach of the disk and its stars) the
  // post chain does not move it: nothing of the hole's own draw is lensed twice
  near(BH.sourceRho(300 * R, R), 300 * R, 300 * R * 0.01, 'far field');
  assert.ok(BH.KEEP_IN >= BH.DISK.rout, 'the remap starts beyond the disk');
  for (const b of [2.7, 3.5, 7.5, BH.DISK.rout, BH.KEEP_IN]) near(BH.sourceB(b), b, 1e-12, `inside ${b} rs the picture is its own`);
  for (const b of [BH.KEEP_OUT, 30, 45, 90]) {
    const rho = (b / BH.RS_CRIT) * R;
    const shown = BH.sourceRho(rho, R);
    const want = ((b - BH.LEVER * BH.deflection(b)) / b) * rho;
    near(shown, want, 1e-12, `b ${b}`);
    assert.ok(shown < rho, 'the picture is pulled toward the hole');
  }
  // the source radius never turns back with the screen radius (no fold, so no duplicate ring)
  let last = -Infinity;
  for (let b = 1; b < 60; b += 0.01) {
    const sb = BH.sourceB(b);
    assert.ok(sb >= last - 1e-9, `monotone at ${b}`);
    last = sb;
  }
  // radial: the same for a screen y up or down (the remap reads only a length)
  const text = BH.holeRemap.toString();
  assert.ok(!/\.y\b/.test(text), 'the remap has no y of its own');
});

ok('the_post_chains_hole_pull_is_the_blackhole_remap_through_the_hook', () => {
  const post = src('tsl/post.js');
  assert.match(post, /holeRemap\(S, p, hole\.c, hole\.r, asp\)\); \/\/ 0\.43\.0 3\.6 hook/);
  assert.doesNotMatch(post, /smoothstep\(hole\.r\.mul\(1\.1\)/);
  // the remap builds from nodes
  const node = BH.holeRemap(S, S.vec2(0.4, 0.3), S.vec2(0.5, 0.5), S.float(0.05), S.vec2(1.6, 1));
  assert.ok(node && node.isNode);
});

ok('the_approaching_side_of_the_disk_is_brighter', () => {
  for (const r of [3.2, 5, 9]) {
    const beta = Math.sqrt(0.5 / (r - 1));
    const toward = BH.dopplerGain(beta, 1, r);
    const away = BH.dopplerGain(beta, -1, r);
    assert.ok(toward > away * 1.5, `r ${r}: ${toward} vs ${away}`);
  }
  near(BH.dopplerGain(0, 0.3, 4), Math.sqrt(1 - 1 / 4), 1e-12, 'a still emitter only reddens');
});

// ---- the eclipse

ok('coverage_is_the_overlap_of_two_discs', () => {
  near(PHYS.coverage(1, 0.9, 0), 0.81, 1e-12, 'annular concentric');
  assert.equal(PHYS.coverage(1, 1.05, 0.03), 1);
  assert.equal(PHYS.coverage(1, 0.9, 2), 0);
  near(PHYS.coverage(1, 1, 1), (2 * Math.acos(0.5) - Math.sqrt(3) / 2) / Math.PI, 1e-9, 'two unit discs one apart');
  let last = 1;
  for (let d = 0; d < 2; d += 0.05) {
    const c = PHYS.coverage(1, 0.9, d);
    assert.ok(c <= last + 1e-12, 'covering falls as the moon leaves');
    last = c;
  }
});

ok('baily_beads_show_only_inside_the_contact_window', () => {
  let any = 0;
  for (const Rm of [0.9, 0.95, 0.99, 1.0, 1.01, 1.04, 1.1]) {
    for (let d = 0; d < 2.2; d += 0.001) {
      const gap = PHYS.contactGap(1, Rm, d);
      const beads = PHYS.beadsLevel(1, Rm, d);
      if (beads > 0) {
        any++;
        assert.ok(gap > 0 && gap < PHYS.BEAD_WINDOW, `Rm ${Rm} d ${d}: gap ${gap}`);
      }
      if (gap <= 0 || gap >= PHYS.BEAD_WINDOW) assert.equal(beads, 0, `Rm ${Rm} d ${d}`);
    }
  }
  assert.ok(any > 100, 'the window has beads');
  assert.equal(PHYS.beadsLevel(1, 0.9, 0), 0, 'a wide ring of fire has none');
  assert.equal(PHYS.beadsLevel(1, 1.06, 0.01), 0, 'a total eclipse has none');
  assert.ok(PHYS.beadsLevel(1, 0.97, 0.01) > 0.5, 'a thin ring breaks into beads');
});

/** The thinnest radial width of sun left round the moon's limb, by marching the angle (independent of contactGap):
 * along each ray from the sun's centre, the sun ends at Rs and the moon (radius Rm, centre d along +x) at its far
 * edge; -1 when the moon does not cover the sun's centre or covers the sun. */
const marchedSliver = (Rs, Rm, d) => {
  let thin = Infinity;
  for (let k = 0; k < 3600; k++) {
    const a = (k / 3600) * 2 * Math.PI;
    const cx = Math.cos(a);
    const bq = cx * d;
    const disc = bq * bq - (d * d - Rm * Rm);
    if (disc < 0 || bq - Math.sqrt(disc) > 0) return -1;
    thin = Math.min(thin, Rs - (bq + Math.sqrt(disc)));
  }
  return thin;
};

ok('the_contact_gap_is_the_thinnest_sliver_of_a_brute_force_march_and_the_beads_follow_it', () => {
  let compared = 0;
  for (const Rm of [0.9, 0.93, 0.97, 0.99]) {
    for (let d = 0; d < 0.12; d += 0.0007) {
      const marched = marchedSliver(1, Rm, d);
      const gap = PHYS.contactGap(1, Rm, d);
      if (marched > 0 && gap > 0) {
        compared++;
        near(gap, marched, 1e-4, `Rm ${Rm} d ${d}`);
        assert.equal(PHYS.beadsLevel(1, Rm, d) > 0, marched < PHYS.BEAD_WINDOW && marched > 0, `beads at gap ${marched}`);
      } else if (Math.abs(marched) > 1e-3) {
        assert.equal(gap > 0, marched > 0, `Rm ${Rm} d ${d}: sign`);
      }
    }
  }
  assert.ok(compared > 200, `compared ${compared}`);
});

ok('the_annular_pass_leaves_a_ring_of_fire_and_dims_the_day_by_half', () => {
  let ring = 0;
  let beads = 0;
  let prev = null;
  for (let s = 0; s <= 1.0001; s += 0.002) {
    const st = PHYS.passOf(s, {});
    assert.ok(st.Rm < 1, 'the moon stays smaller than the sun: never total');
    if (Math.abs(st.x) < 0.008) {
      ring++;
      near(st.cover, st.Rm * st.Rm, 0.01, 'concentric: the moon hides Rm^2 of the sun');
      assert.ok(1 - st.cover > 0.1, 'a ring of fire is left');
      assert.ok(st.dim > 0.4 && st.dim < 0.75, `the day dims by about half: ${st.dim}`);
      assert.equal(st.beads, 0, 'no beads at the ring');
    }
    beads = Math.max(beads, st.beads);
    prev = st;
  }
  assert.ok(ring > 20 && beads > 0.5, 'the ring holds a while and the beads show at the contacts');
  assert.ok(PHYS.passOf(0, {}).fade === 0 && PHYS.passOf(1, {}).fade === 0 && PHYS.passOf(0.5, {}).fade === 1);
  assert.ok(prev);
});

ok('the_eclipse_to_black_hole_sequence_runs_its_phases_in_order', () => {
  const seen = [];
  let lastI = -1;
  let ringMax = 0;
  let totalAt = null;
  let holeAt = null;
  for (let s = 0; s <= 1.00001; s += 0.001) {
    const st = PHYS.sequenceOf(s, {});
    assert.ok(st.i >= lastI, `the phase never goes back at ${s}`);
    lastI = st.i;
    if (!seen.includes(st.phase)) seen.push(st.phase);
    assert.equal(st.phase, PHYS.PHASES[st.i]);
    if (st.phase === 'annular') {
      assert.ok(st.cover < 0.95 && 1 - st.cover > 0.05, 'annular: a ring of the sun is left');
      ringMax = Math.max(ringMax, st.dim);
    }
    if (st.phase === 'hold') {
      assert.equal(st.cover, 1, 'hold: the sun is wholly hidden');
      assert.ok(st.corona > 0.9 && st.dim > 0.85, 'hold: the corona and the dark');
      assert.equal(st.hole, 0);
      totalAt ??= s;
    }
    if (st.phase === 'hole') {
      assert.equal(st.eclipse, 0, 'hole: the eclipse is gone');
      assert.equal(st.hole, 1);
      assert.ok(st.disk > 0.99 && st.lens > 0.99 && st.corona === 0);
      holeAt ??= s;
    }
    if (st.phase === 'approach') assert.ok(st.disk === 0 && st.hole === 0 && st.lens === 0);
  }
  assert.deepEqual(seen, [...PHYS.PHASES], 'every phase, in order');
  assert.ok(ringMax > 0.4 && totalAt < holeAt);
  assert.equal(PHYS.sequenceOf(0, {}).fade, 0);
  assert.equal(PHYS.sequenceOf(1, {}).fade, 0);
  // the dark disc at totality and the hole's shadow are one size: the change shows only in the light
  assert.equal(PHYS.sequenceOf(0.55, {}).Rm, PHYS.HOLE_R);
  // beads at both contacts of the sequence (the moon going inside the sun's edge and growing over it), nowhere else
  let beadSpans = 0;
  let inBeads = false;
  for (let s = 0; s <= 1; s += 0.0005) {
    const st = PHYS.sequenceOf(s, {});
    const gap = PHYS.contactGap(1, st.Rm, st.d);
    if (st.beads > 0) assert.ok(gap > 0 && gap < PHYS.BEAD_WINDOW, `beads outside the window at ${s}`);
    if (st.beads > 0 && !inBeads) beadSpans++;
    inBeads = st.beads > 0;
  }
  assert.ok(beadSpans >= 2, `beads at the contacts: ${beadSpans}`);
});

// ---- the comet, the meteor, the planet

const unit = (v) => {
  const l = Math.hypot(v.x, v.y, v.z);
  return { x: v.x / l, y: v.y / l, z: v.z / l };
};
const dot3 = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;

ok('a_comets_tail_points_away_from_the_sun_and_the_dust_tail_bends_behind_its_motion', () => {
  const out = { x: 0, y: 0, z: 0 };
  const head = { x: 12, y: 40, z: -160 };
  for (let i = 0; i < 40; i++) {
    const sun = unit({ x: Math.sin(i * 1.3), y: Math.cos(i * 0.7), z: Math.sin(i * 2.9) });
    for (const s of [0.2, 0.6, 1]) {
      PHYS.tailPoint(out, head, sun, s, 30, 0, null);
      const away = unit({ x: out.x - head.x, y: out.y - head.y, z: out.z - head.z });
      near(dot3(away, { x: -sun.x, y: -sun.y, z: -sun.z }), 1, 1e-9, 'the ion tail is straight away from the sun');
    }
    const vel = { x: -0.9, y: -0.3, z: 0 };
    PHYS.tailPoint(out, head, sun, 1, 30, 0.35, vel);
    const dust = unit({ x: out.x - head.x, y: out.y - head.y, z: out.z - head.z });
    assert.ok(dot3(dust, { x: -sun.x, y: -sun.y, z: -sun.z }) > 0.85, 'the dust tail still leaves the sun');
    const ion = { x: 0, y: 0, z: 0 };
    PHYS.tailPoint(ion, head, sun, 1, 30, 0, null);
    assert.ok((out.x - ion.x) * vel.x + (out.y - ion.y) * vel.y < 0, 'it lags the motion');
  }
});

ok('a_meteor_burns_up_it_lights_then_shrinks_and_cools_to_nothing', () => {
  let lastSize = 2;
  let lastHeat = 2;
  let peakAt = 0;
  let peak = 0;
  for (let s = 0; s <= 1.0001; s += 0.01) {
    const m = PHYS.meteorOf(s, {});
    assert.ok(m.size <= lastSize + 1e-12 && m.heat <= lastHeat + 1e-12, 'it only shrinks and cools');
    lastSize = m.size;
    lastHeat = m.heat;
    if (m.lit > peak) { peak = m.lit; peakAt = s; }
  }
  assert.equal(PHYS.meteorOf(0, {}).lit, 0);
  assert.equal(PHYS.meteorOf(1, {}).lit, 0);
  assert.ok(peakAt > 0.1 && peakAt < 0.6 && peak > 0.7, `peak ${peak} at ${peakAt}`);
  assert.ok(PHYS.meteorOf(0.1, {}).heat > 0.9 && PHYS.meteorOf(0.95, {}).heat < 0.1, 'white hot to red');
});

ok('the_rings_shadow_on_the_planet_is_where_a_marched_ray_meets_the_ring', () => {
  const n = unit({ x: 0.2, y: 1, z: 0.35 });
  const rin = 1.38;
  const rout = 2.25;
  let agree = 0;
  let total = 0;
  let shadowed = 0;
  for (let i = 0; i < 2000; i++) {
    const L = unit({ x: Math.sin(i * 0.37) * 0.8, y: Math.sin(i * 1.7) * 0.5 + 0.1, z: 0.8 });
    const P = unit({ x: Math.sin(i * 2.3), y: Math.cos(i * 1.1), z: Math.sin(i * 0.73) });
    if (dot3(P, L) <= 0.05) continue;
    total++;
    // an independent march along the ray toward the light, watching for the plane's crossing
    let hit = false;
    let prev = dot3(P, n);
    for (let t = 0.002; t < 8; t += 0.002) {
      const q = { x: P.x + L.x * t, y: P.y + L.y * t, z: P.z + L.z * t };
      const side = dot3(q, n);
      if (prev * side <= 0 && t > 0.002) {
        const r = Math.hypot(q.x, q.y, q.z);
        if (r >= rin && r <= rout) { hit = true; break; }
      }
      prev = side;
    }
    if (hit) shadowed++;
    if (hit === PHYS.ringShadow(P, L, n, rin, rout)) agree++;
  }
  assert.ok(agree / total > 0.995, `agreement ${agree}/${total}`);
  assert.ok(shadowed > total * 0.05 && shadowed < total * 0.6, `the ring shades part of the lit side: ${shadowed}/${total}`);
});

// ---- the module in the plan

const CAM = { x: 0, y: 7, z: 0 };
const FLAT = { riverX: () => 0, half: () => 6, ground: () => 0 };
const lib = createLib(T, S, 'webgl2');
const makeCtx = (sun = [0.5, 0.2, -0.84]) => ({
  T, S, lib, u: lib.uniformBlock(), env: { sunDir: { value: new T.Vector3(...sun).normalize() }, sunDisc: { value: 1 } },
});
const livefeed = { running: true, silent: false, features: { l: 0.5, r: 0.5, loud: 0.5 } };
const sceneOf = (kind, {
  seed = 4, ctx = makeCtx(), light = 1, calm = false, live = false,
} = {}) => {
  const plan = PLAN.createObjectPlan();
  plan.reset(seed);
  if (!live) plan.force(kind, true);
  // a live start: the VJ's swap names the kind on the first step
  let swapEvents = live ? [{ type: 'vj-swap', cat: 'object', item: kind }] : [];
  const vj = live ? { fresh: (c, r) => r[0], seen() {} } : null;
  const mod = SPACE.createSpace();
  const group = mod.build(ctx);
  const sprites = [];
  group.traverse((c) => { if (c.isSprite) sprites.push(c); });
  let t = 0;
  const frame = () => ({ t, dt: 1 / 30, u: { light, calm: calm ? 1 : 0 }, camera: null });
  const setLight = (v) => { light = v; calm = v > 0 && v < 1; };
  const step = (to) => {
    while (t < to) {
      t += 1 / 30;
      const frameNo = Math.round(t * 30);
      // a beat event every half second (the plan's pulse follows the events)
      const events = !live && frameNo % 15 === 0 ? [...swapEvents, { type: 'beat', beat: frameNo / 15, bpm: 120 }] : swapEvents;
      plan.step({
        t, dt: 1 / 30, cam: CAM, events, director: { beat: t * 2 }, live: livefeed, world: FLAT, q: 1, calm, moonUp: false, worldKind: null, vj,
      });
      swapEvents = [];
      mod.update(frame(), plan.draw);
    }
  };
  return {
    plan, mod, ctx, sprites, step, group, setLight,
    quads: () => sprites.map((s) => s.count),
    get t() { return t; },
  };
};

ok('the_space_module_has_its_kinds_ready_and_takes_the_comet_the_planet_and_the_black_hole', () => {
  assert.deepEqual([...SPACE.READY].sort(), [...SPACE.KINDS].sort());
  assert.deepEqual([...SPACE.TAKES].sort(), ['blackhole', 'comet', 'planet']);
  for (const k of ['asteroids', 'ringed', 'station', 'meteors', 'eclipse', 'eclipsehole']) assert.equal(debugOf(`?vg-debug=obj:${k}`).obj, k);
  for (const k of SPACE.TAKES) assert.ok(PLAN.NAMES.includes(k));
  const plan = PLAN.createObjectPlan();
  plan.reset(2);
  plan.force('comet', true);
  for (let i = 1; i < 60; i++) plan.step({ t: i / 30, dt: 1 / 30, cam: CAM, events: [], director: { beat: i / 15 }, live: livefeed, world: FLAT, q: 1 });
  assert.ok(plan.moments().includes('comet') && plan.out.lights.n === 0, 'the plan writes nothing for a taken kind');
});

ok('each_light_kind_draws_through_the_plan_within_the_light_table', () => {
  for (const kind of ['asteroids', 'station', 'meteors', 'comet']) {
    const sc = sceneOf(kind);
    let most = 0;
    for (let k = 1; k <= 40; k++) {
      sc.step(k * 0.5);
      most = Math.max(most, sc.plan.out.lights.n);
    }
    assert.ok(most > 10, `${kind} draws lights (${most})`);
    assert.ok(most <= 160, `${kind} stays light: ${most} of ${PLAN.OBJECTS.lights}`);
  }
});

ok('the_comets_lights_trail_away_from_the_sun_in_the_scene', () => {
  const sun = [0.6, 0.15, -0.78];
  const sc = sceneOf('comet', { ctx: makeCtx(sun) });
  sc.step(4);
  const L = sc.plan.out.lights;
  const m = sc.plan.draw.moment('comet');
  const a = sc.t - m.born;
  const head = { x: m.x + m.vx * a, y: m.y + m.vy * a, z: m.z };
  const s = unit({ x: sun[0], y: sun[1], z: sun[2] });
  // the ion tail's lights are the thin ones (hue 0.12 to 0.22): every one lies on the line away from the sun
  let ion = 0;
  for (let i = 0; i < L.n; i++) {
    const hue = L.pos[i * 4 + 3];
    if (hue < 0.11 || hue > 0.23) continue;
    const v = { x: L.pos[i * 4] - head.x, y: L.pos[i * 4 + 1] - head.y, z: L.pos[i * 4 + 2] - head.z };
    if (Math.hypot(v.x, v.y, v.z) < 1e-3) continue;
    ion++;
    near(dot3(unit(v), { x: -s.x, y: -s.y, z: -s.z }), 1, 1e-4, 'an ion tail light');
  }
  assert.ok(ion >= 8, `ion tail lights ${ion}`);
});

ok('the_ringed_giant_and_the_planet_draw_one_shaded_quad_with_a_unit_light', () => {
  for (const kind of ['ringed', 'planet']) {
    const sc = sceneOf(kind);
    sc.step(6);
    assert.equal(sc.quads().reduce((a, b) => a + b, 0), 1, `${kind}: one quad`);
    assert.equal(sc.plan.out.bodies.n, 0, 'no body of the plan');
  }
});

ok('the_eclipse_dims_the_sky_at_the_ring_and_gives_it_back_when_it_ends', () => {
  const sc = sceneOf('eclipse');
  let peak = 0;
  let quads = 0;
  for (let k = 1; k <= 70; k++) {
    sc.step(k * 0.5);
    peak = Math.max(peak, sc.ctx.u.dim.value);
    quads = Math.max(quads, sc.quads().reduce((a, b) => a + b, 0));
  }
  assert.equal(quads, 1, 'one eclipse quad');
  assert.ok(peak > 0.4 && peak < 0.8, `an annulus dims the day by about half: ${peak}`);
  sc.plan.force(null);
  sc.step(sc.t + 200);
  assert.equal(sc.ctx.u.dim.value, 0, 'the dimming ends with the eclipse');
});

ok('the_eclipse_to_black_hole_set_piece_draws_the_eclipse_then_the_hole_and_lenses_only_late', () => {
  const sc = sceneOf('eclipsehole', { seed: 6 });
  const log = [];
  const secs = SPACE.ECLIPSE.sequenceS;
  for (let k = 1; k * 0.5 <= secs; k++) {
    sc.step(k * 0.5);
    const m = sc.plan.draw.moment('eclipsehole');
    const s = (sc.t - m.born) / secs;
    const [ecl, , hole] = [sc.sprites[0].count, sc.sprites[1].count, sc.sprites[2].count];
    log.push({
      s, ecl, hole, lens: sc.plan.out.hole.on, r: sc.plan.out.hole.r, dim: sc.ctx.u.dim.value,
    });
  }
  const at = (s) => log.reduce((a, b) => (Math.abs(b.s - s) < Math.abs(a.s - s) ? b : a));
  assert.deepEqual([at(0.1).ecl, at(0.1).hole, at(0.1).lens], [1, 0, false], 'approach: the eclipse alone');
  assert.deepEqual([at(0.25).ecl, at(0.25).hole, at(0.25).lens], [1, 0, false], 'annular');
  assert.ok(at(0.25).dim > 0.4 && at(0.25).dim < 0.8, `annular dim ${at(0.25).dim}`);
  assert.ok(at(0.55).dim > 0.8 && at(0.55).hole === 0, `total: dark ${at(0.55).dim}`);
  assert.equal(at(0.72).hole, 1, 'morph: the hole grows in');
  assert.equal(at(0.72).lens, true, 'and lenses');
  assert.deepEqual([at(0.93).ecl, at(0.93).hole, at(0.93).lens], [0, 1, true], 'the black hole alone');
  assert.ok(at(0.93).r > 0, 'its lens has a radius');
  assert.ok(at(0.93).dim < at(0.55).dim * 0.7, 'the day comes back');
  const first = log.find((e) => e.lens);
  assert.ok(first.s > 0.6, `the lens starts with the morph (${first.s})`);
});

ok('a_black_hole_draws_its_quad_and_the_lens_and_nothing_at_rest', () => {
  const sc = sceneOf('blackhole');
  sc.step(0.2);
  sc.step(8);
  assert.equal(sc.sprites[2].count, 1, 'the hole quad');
  assert.ok(sc.plan.out.hole.on && sc.plan.out.hole.r > 8, `its lens ${sc.plan.out.hole.r}`);
  sc.plan.force(null);
  sc.step(sc.t + 200);
  assert.deepEqual(sc.quads(), [0, 0, 0], 'nothing drawn once it has gone');
  assert.equal(sc.plan.out.hole.on, false);
});

ok('calm_softens_the_eclipse_and_halves_the_meteors', () => {
  const peakOf = (opts) => {
    const sc = sceneOf('eclipse', opts);
    let peak = 0;
    for (let k = 1; k <= 70; k++) {
      sc.step(k * 0.5);
      peak = Math.max(peak, sc.ctx.u.dim.value);
    }
    return peak;
  };
  const full = peakOf({});
  const calm = peakOf({ light: 0.5, calm: true });
  assert.ok(calm > 0 && calm < full * 0.7, `calm ${calm} vs full ${full}`);
  const count = (opts) => {
    const sc = sceneOf('meteors', opts);
    let most = 0;
    for (let k = 1; k <= 24; k++) { sc.step(k * 0.5); most = Math.max(most, sc.plan.out.lights.n); }
    return most;
  };
  assert.ok(count({ light: 0.5, calm: true }) < count({}), 'calm: fewer meteors');
});

/** Everything the scene shows, as numbers: the plan's lights, the quads' counts, the dimming, the sky's sun disc. */
const pictureOf = (sc) => JSON.stringify([
  Array.from(sc.plan.out.lights.pos.slice(0, sc.plan.out.lights.n * 4)), Array.from(sc.plan.out.lights.size.slice(0, sc.plan.out.lights.n)),
  sc.quads(), sc.ctx.u.dim.value, sc.ctx.env.sunDisc.value, sc.plan.out.hole.on, sc.plan.out.hole.r,
]);

ok('still_holds_a_frozen_pose_of_every_kind_bodies_drawn_dimming_kept_and_no_new_streaks', () => {
  const ats = {
    asteroids: 9, station: 9, meteors: 9, comet: 2, eclipse: 17, eclipsehole: 0.55 * SPACE.ECLIPSE.sequenceS, ringed: 9, planet: 9, blackhole: 9,
  };
  for (const [kind, at] of Object.entries(ats)) {
    const sc = sceneOf(kind, { seed: 6 });
    sc.step(at);
    sc.setLight(0);
    sc.step(sc.t + 0.1);
    const frozen = pictureOf(sc);
    const drawn = sc.plan.out.lights.n + sc.quads().reduce((x, y) => x + y, 0);
    assert.ok(drawn > 0, `${kind}: its bodies are drawn at Still (${drawn})`);
    sc.step(sc.t + 4);
    assert.equal(pictureOf(sc), frozen, `${kind}: the picture does not move at Still`);
    if (kind === 'eclipse' || kind === 'eclipsehole') assert.ok(sc.ctx.u.dim.value > 0.3, `${kind}: the dimming stays (${sc.ctx.u.dim.value})`);
    // and moves again when the motion comes back
    sc.setLight(1);
    sc.step(sc.t + 3);
    if (kind !== 'ringed' && kind !== 'planet') assert.notEqual(pictureOf(sc), frozen, `${kind}: runs again at Full`);
  }
});

ok('a_calm_toggle_does_not_jump_the_slow_motions', () => {
  const sc = sceneOf('asteroids', { seed: 6 });
  sc.step(10);
  const before = Array.from(sc.plan.out.lights.pos.slice(0, sc.plan.out.lights.n * 4));
  sc.setLight(0.5);
  sc.step(sc.t + 1 / 30);
  const after = Array.from(sc.plan.out.lights.pos.slice(0, sc.plan.out.lights.n * 4));
  let jump = 0;
  for (let i = 0; i < before.length; i++) jump = Math.max(jump, Math.abs(before[i] - after[i]));
  assert.ok(jump < 1, `one frame across the toggle moves a rock by ${jump}`);
});

ok('the_module_leaves_u_dim_to_other_writers_while_it_has_no_eclipse', () => {
  const sc = sceneOf('asteroids');
  sc.ctx.u.dim.value = 0.7;
  sc.step(5);
  assert.equal(sc.ctx.u.dim.value, 0.7, 'no eclipse, no write');
  const ec = sceneOf('eclipse');
  ec.ctx.u.dim.value = 0.7;
  ec.step(14);
  assert.ok(ec.ctx.u.dim.value !== 0.7 && ec.ctx.u.dim.value > 0.3, 'an eclipse owns it');
});

ok('the_eclipse_that_becomes_a_hole_is_rare_the_plan_never_starts_it_the_vjs_swap_does', () => {
  const pool = ['asteroids', 'eclipse', 'eclipsehole', 'ringed', 'station', 'meteors', 'comet', 'planet', 'blackhole'];
  for (const section of ['intro', 'build', 'drop', 'break']) {
    const { kinds } = PLAN.candidatesOf({ pool, section, ready: SPACE.READY });
    assert.ok(kinds.includes('eclipse') && !kinds.includes('eclipsehole'), `${section}: ${kinds}`);
  }
  assert.match(src('layers/objects-plan.js'), /RARE\.object\.includes\(k\)\) continue; \/\/ 0\.43\.0 3\.6 hook/);
  // a plan on its own, over a long song with every kind possible, never starts it
  const plan = PLAN.createObjectPlan();
  plan.reset(9);
  const vj = { fresh: (c, r) => r[0], seen() {} };
  let started = false;
  for (let i = 1; i <= 3 * 60 * 30; i++) {
    const t = i / 30;
    const events = i % 15 === 0 ? [{ type: 'beat', beat: i / 15 }] : [];
    if (i % 900 === 0) events.push({ type: 'section', section: ['build', 'drop', 'break'][(i / 900) % 3] });
    plan.step({ t, dt: 1 / 30, cam: CAM, events, director: { beat: t * 2 }, live: livefeed, world: FLAT, q: 1, vj });
    if (plan.moments().includes('eclipsehole')) started = true;
  }
  assert.equal(started, false, 'three minutes of music: no eclipsehole of the plan');
  // the swap starts it at once (on a plan with a free slot)
  plan.reset(9);
  plan.step({ t: 200, dt: 1 / 30, cam: CAM, events: [{ type: 'vj-swap', cat: 'object', item: 'eclipsehole' }], director: { beat: 400 }, live: livefeed, world: FLAT, q: 1, vj });
  assert.ok(plan.moments().includes('eclipsehole'), 'a swap starts it');
});

ok('a_started_sequence_plays_once_and_faster_so_the_morph_lands_in_the_drop_a_forced_one_keeps_its_length', () => {
  const secs = SPACE.ECLIPSE.sequenceS;
  const firstLens = (opts) => {
    const sc = sceneOf('eclipsehole', { seed: 6, ...opts });
    for (let k = 1; k * 0.5 <= secs * 1.5; k++) {
      sc.step(k * 0.5);
      if (sc.plan.out.hole.on) return { at: sc.t, sc };
    }
    return { at: Infinity, sc };
  };
  const live = firstLens({ live: true });
  const forced = firstLens({});
  assert.ok(live.at < 0.62 * secs / SPACE.ECLIPSE.liveRate + 3, `the VJ's morph begins at ${live.at} s`);
  assert.ok(forced.at > 0.6 * secs, `a forced one keeps its ${secs} s (${forced.at})`);
  assert.ok(live.at < forced.at * 0.7);
  // once: after its end nothing repeats while its moment lives
  const sc = live.sc;
  sc.step(secs / SPACE.ECLIPSE.liveRate + 4);
  assert.deepEqual(sc.quads(), [0, 0, 0], 'the sequence is over');
  assert.ok(sc.plan.moments().includes('eclipsehole'), 'its moment is still alive');
  sc.step(secs / SPACE.ECLIPSE.liveRate + 12);
  assert.deepEqual(sc.quads(), [0, 0, 0], 'and does not start over');
});

ok('the_sky_bodies_sit_where_the_default_camera_frames_them_and_the_skys_own_sun_fades_for_an_eclipse', () => {
  const deg = (r) => (r * 180) / Math.PI;
  // the default camera: y 6, looking at y 3.6 over 34, fov 55: the frame's top edge
  const top = deg(Math.atan2(3.6 - 6, 34) + (27.5 * Math.PI) / 180);
  for (const kind of ['eclipse', 'eclipsehole']) {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const sc = sceneOf(kind, { seed });
      sc.step(12);
      const m = sc.plan.draw.moment(kind);
      assert.ok(m.y >= 38 && m.y <= 52, `${kind}: y ${m.y}`);
      const el = Math.atan2(m.y - 6, 225);
      const corona = deg(el + 4 * Math.atan2(SPACE.ECLIPSE.sun, 225));
      assert.ok(corona < top, `${kind} seed ${seed}: the corona reaches ${corona} deg, the frame ${top}`);
    }
  }
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const sc = sceneOf('ringed', { seed });
    sc.step(6);
    const m = sc.plan.draw.moment('ringed');
    assert.ok(m.y >= 40 && m.y <= 52, `ringed y ${m.y}`);
  }
  // the sky's sun disc: one sun while an eclipse shows
  const sc = sceneOf('eclipse');
  assert.equal(sc.ctx.env.sunDisc.value, 1);
  sc.step(14);
  assert.ok(sc.ctx.env.sunDisc.value < 0.2, `the sky's sun disc fades: ${sc.ctx.env.sunDisc.value}`);
  sc.plan.force(null);
  sc.step(sc.t + 200);
  assert.equal(sc.ctx.env.sunDisc.value, 1, 'and comes back');
  const sky = src('layers/sky.js');
  assert.match(sky, /sunDisc: uniform\(1\), \/\/ 0\.43\.0 3\.6 hook/);
  assert.match(sky, /\.mul\(4\)\.mul\(env\.sunDisc\)/);
});

ok('two_forced_builds_starting_at_one_time_each_get_placed', () => {
  const mod = SPACE.createSpace();
  mod.build(makeCtx());
  const mk = (kk) => ({
    on: true, born: 5, k: kk, side: 1, x: 0, y: 0, z: -100, size: 1, forced: true, ph: 0.5,
  });
  const off = { on: false };
  const none = () => {};
  const run = (m) => {
    mod.update({ t: 6, dt: 1 / 30, u: { light: 1 } }, {
      moment: (k) => (k === 'meteors' ? m : off), vis: (k) => (k === 'meteors' ? 1 : 0), react: { pulse: 0, loud: 0 }, t: 6, cam: CAM, qs: 1,
      put: { light: none }, size: none, cnt: (a) => a, hole: null,
    });
  };
  const a = mk(11);
  const b = mk(12);
  run(a);
  run(b);
  assert.ok(a.y >= 52, `the first is placed (${a.y})`);
  assert.ok(b.y >= 52, `the second, at the same start time, is placed too (${b.y})`);
});

ok('a_shed_layer_gives_the_light_back', () => {
  const sc = sceneOf('eclipsehole', { seed: 6 });
  sc.step(0.55 * SPACE.ECLIPSE.sequenceS);
  assert.ok(sc.ctx.u.dim.value > 0.5);
  sc.mod.shed();
  assert.equal(sc.ctx.u.dim.value, 0);
  assert.match(src('layers/objects.js'), /g\.shed\?\.\(\); \/\/ 0\.43\.0 3\.6 hook/);
  sc.mod.dispose();
});

ok('a_still_is_pure_the_same_seed_and_time_give_the_same_numbers', () => {
  const run = (kind) => {
    const sc = sceneOf(kind, { seed: 11 });
    sc.step(9);
    const L = sc.plan.out.lights;
    return [Array.from(L.pos.slice(0, L.n * 4)), sc.ctx.u.dim.value, sc.quads()];
  };
  for (const kind of ['asteroids', 'station', 'meteors', 'comet', 'eclipse', 'eclipsehole', 'ringed']) {
    assert.deepEqual(run(kind), run(kind), kind);
  }
  const code = src('layers/objects/space.js') + src('layers/objects/space-physics.js') + src('layers/objects/space-draw.js') + src('tsl/blackhole.js');
  assert.doesNotMatch(code, /Math\.random|Date\.now|performance\.now/);
});

// the shared scan (fixtures/alloc-scan.mjs): every function of the factory (placement, ages, the sun, update)
const stepFindings = (text) => scanModule(text, [], { min: 5 });

ok('nothing_in_a_step_allocates_and_the_guard_can_fail', () => {
  const text = src('layers/objects/space.js');
  assert.deepEqual(stepFindings(text), [], 'no allocation in the step');
  // the guard is red on an escaping literal, a closure and a new
  const red = (stmt) => stepFindings(text.replace('const soft', `${stmt} const soft`));
  assert.ok(red('const esc = [1, 2];').some((l) => l.includes('an array literal')));
  assert.ok(red('const esc = { a: 1 };').some((l) => l.includes('an object literal')));
  assert.ok(red('const esc = () => 1;').some((l) => l.includes('an arrow function')));
  assert.ok(red('const esc = new T.Vector3();').some((l) => l.startsWith('new')));
  const draws = src('layers/objects/space-draw.js') + src('tsl/blackhole.js');
  assert.doesNotMatch(draws.slice(draws.indexOf('set(k')), /\.set\(\[/);
});

ok('the_physics_helpers_the_step_calls_write_into_a_record_and_the_guard_covers_them', () => {
  const phys = src('layers/objects/space-physics.js');
  const helpers = ['passOf', 'sequenceOf', 'meteorOf', 'tailPoint'];
  const find = (text) => scanModule(text, helpers, { min: 5 }).filter((l) => !/step functions found/.test(l));
  assert.deepEqual(find(phys), [], 'no allocation in the per-step helpers');
  // red on the old shape: a helper that returns a new object per call
  const old = phys.replace('out.fade = smooth(0, 0.04, s) * (1 - smooth(0.94, 1, s));\n  return out;',
    'return { x, fade: smooth(0, 0.04, s) };');
  assert.notEqual(old, phys);
  assert.ok(find(old).some((l) => l.includes('an object literal') && l.includes('passOf')), find(old).join('\n'));
  const rec = {};
  assert.equal(PHYS.passOf(0.5, rec), rec, 'the record is the result');
  assert.equal(PHYS.meteorOf(0.3, rec), rec);
  assert.equal(PHYS.sequenceOf(0.3, rec), rec);
});

ok('the_draws_declare_their_cost_one_quad_each_and_none_while_nothing_shows', () => {
  const sc = sceneOf('eclipse');
  assert.deepEqual(sc.quads(), [0, 0, 0], 'built at rest: no quad draws');
  assert.equal(sc.sprites.length, 3);
  // the geodesic loop is bounded and the hole is its own draw, not a branch of the composite
  assert.ok(BH.GEO.steps <= 128);
  const post = src('tsl/post.js');
  assert.doesNotMatch(post, /Loop\(BH|GEO\.steps/);
});

console.log(failed ? `voidgarden-space: ${failed} FAILED` : `voidgarden-space: ${n} ok`);
if (failed) process.exitCode = 1;
