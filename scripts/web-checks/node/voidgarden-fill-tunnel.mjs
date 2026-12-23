/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the tunnel's fill (themes/voidgarden/worlds/fill/tunnel.js, tsl/tunnel.js's surfaces, worlds/tunnel.js's
// wiring): eleven surfaces and five set pieces built with the vendored three.js and TSL (nodes made, no GPU), the life's
// pools and clock, and the fill's hand-over through the real worlds/index.js record: made ahead, taken without a build,
// a dropped one frees only its own, a world jump into and out of the tunnel.
// Run: node voidgarden-fill-tunnel.mjs [part of a case's name].
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const T = await import(`${WEB}vendor/three.webgpu.js`);
const S = await import(`${WEB}vendor/three.tsl.js`);
const FILL = await import(`${WEB}worlds/fill.js`);
const { SURFACE_ORDER, SURFACES, LIQUID } = await import(`${WEB}tsl/tunnel.js`);
const { createTunnelNodes, windowMaterial, forkMaterial, lightsOf } = await import(`${WEB}tsl/tunnel.js`);
const SPONGE = await import(`${WEB}worlds/tunnel-sponge.js`);
const { createFillKit } = await import(`${WEB}worlds/fill-kit.js`);
const { createWorldRuntime, moduleOf, createModules } = await import(`${WEB}worlds/index.js`);
const { debugOf } = await import(`${WEB}debug.js`);
const { TUBE } = await import(`${WEB}worlds/tunnel.js`);
const { GATE, around } = await import(`${WEB}worlds/fill/tunnel.js`);
const SHAPE = await import(`${WEB}worlds/tunnel-shape.js`);

const { CLEAR, CELL, fillOf, surfaceNames, pieceNames, surfaceWord, pieceWord, placePieces } = FILL;

let n = 0;
const only = process.argv[2];
const ok = (name, fn) => {
  if (only && !name.includes(only)) return;
  fn();
  n++;
  console.log('ok', name);
};
const okLater = async (name, fn) => {
  if (only && !name.includes(only)) return;
  await fn();
  n++;
  console.log('ok', name);
};
const read = (f) => readFileSync(new URL(WEB + f, import.meta.url), 'utf8');
const settle = () => new Promise((resolve) => { setImmediate(resolve); });

// ---------------------------------------------------------------- a context with the real three.js and TSL

const uniforms = () => ({
  time: S.uniform(0), bass: S.uniform(0.5), mid: S.uniform(0.4), high: S.uniform(0.3), loud: S.uniform(0.5), fade: S.uniform(1), light: S.uniform(1),
  colA: S.uniform(new T.Color(0.5, 0.9, 1)), colB: S.uniform(new T.Color(1, 0.5, 0.3)), baseA: { getHexString: () => '7fe0ff' }, baseB: { getHexString: () => 'ff7a4d' },
});

function makeCtx() {
  const gate = {};
  const pending = new Promise((resolve) => { gate.open = resolve; });
  const log = [];
  const hidden = [];
  const scene = new T.Scene();
  const land = { applyWorld() {}, warmWorld() { return []; }, releaseWorld() {} };
  const ctx = {
    T, S, u: uniforms(), atlas: new T.Texture(), audio: { spectrum: () => S.float(0.3) },
    terrain: { height: () => 0, riverX: () => 0 }, land, chain: { applyWorld() {}, warmWorld: () => Promise.resolve(), releaseWorld() {} },
    scene, camera: new T.PerspectiveCamera(), gpu: { compile: (sc) => { log.push(sc.children.length); sc.traverse((o) => { if (!o.visible) hidden.push(o.name || o.type); }); return pending; } }, lib: {},
  };
  ctx.fill = createFillKit(ctx);
  return { ctx, gate, log, hidden };
}

const frame = ({ z = -100, loud = 0.5, energy = 0.5, dt = 0.016, events = [], sections = 0, wfx = true, level = 1, time = 3 } = {}) => ({
  t: time, dt, cam: { x: 0, y: 4, z }, budget: { wfx }, wfx, palette: ['#7fe0ff', '#ff7a4d'], seed: 7,
  u: { time, loud, light: level, bass: 0.5, mid: 0.4, high: 0.3 }, director: { groove: { energy }, sections },
  events, cues: {}, motion: level === 1 ? 'full' : level === 0.5 ? 'calm' : 'still',
});

/** A runtime with the real modules (a fresh tunnel) on a fresh context. */
function rig() {
  const w = makeCtx();
  const rt = createWorldRuntime(w.ctx, { ...createModules() });
  rt.select('ground');
  return { ...w, rt };
}

// ---------------------------------------------------------------- surfaces

ok('the_pipes_and_cables_surface_is_gone_from_the_order_the_functions_and_the_registry', () => {
  assert.ok(!SURFACE_ORDER.includes('cables'));
  assert.ok(!('cables' in SURFACES));
  assert.ok(!surfaceNames('tunnel').includes('cables'));
});

ok('the_tunnel_registers_eleven_surfaces_and_five_pieces_and_no_test_fill', () => {
  assert.deepEqual(surfaceNames('tunnel'), [...SURFACE_ORDER]);
  assert.equal(surfaceNames('tunnel').length, 11);
  assert.deepEqual(surfaceNames('tunnel').slice(0, 4), ['rings', 'hex', 'veins', 'data'], 'today\'s styles come first');
  assert.deepEqual(pieceNames('tunnel'), ['chamber', 'branch', 'catwalk', 'fan', 'gate']);
  assert.equal(LIQUID, 10);
  for (const name of SURFACE_ORDER) {
    assert.equal(surfaceWord(`tunnel:${name}`).surface, name);
    assert.deepEqual(debugOf(`?vg-debug=world:tunnel,tunnel:${name}`).unknown, [], name);
    assert.deepEqual(debugOf(`?vg-debug=world:tunnel,tunnel:${name}`).surface, { world: 'tunnel', surface: name });
  }
  for (const name of pieceNames('tunnel')) {
    assert.equal(pieceWord(`piece:${name}`), name);
    assert.deepEqual(debugOf(`?vg-debug=world:tunnel,piece:${name}`).unknown, [], name);
  }
  assert.equal(surfaceWord('tunnel:testfill'), null, 'the test surfaces are gone');
  assert.equal(surfaceWord('tunnel:testfill3'), null);
  assert.equal(pieceWord('piece:testcube'), null, 'and the test piece');
  assert.deepEqual(debugOf('?vg-debug=tunnel:testfill').unknown, ['tunnel:testfill']);
  for (const p of Object.values(fillOf('tunnel').pieces)) assert.ok(!p.debugOnly, 'every piece is in play');
});

ok('every_surface_makes_a_colour_node_graph_and_each_has_its_own_code', () => {
  const { ctx } = makeCtx();
  const P = S.positionWorld;
  const uvw = {
    zc: P.z, sc: P.x, ang: S.atan(P.x, P.y), round: S.abs(S.atan(P.x, P.y)).div(Math.PI), pulse: S.float(0.5), lamp: S.vec3(1, 0.5, 0.2), tint: S.vec3(0.3, 0.6, 0.9),
    tri: S.vec3(0.5, 1, 0.5), P,
  };
  const seen = new Set();
  for (const name of SURFACE_ORDER) {
    const node = SURFACES[name](ctx, uvw);
    assert.ok(node && typeof node.getNodeType === 'function', `${name} is a node`);
    // a surface is a vec3 colour
    seen.add(SURFACES[name].toString());
  }
  assert.equal(seen.size, 11, 'eleven different bodies');
  // without the atlas the data wall is the rings (as before)
  const bare = { ...ctx, atlas: null };
  assert.ok(SURFACES.data(bare, uvw));
});

ok('the_old_styles_are_surfaces_and_the_hook_of_a_style_and_of_its_surface_make_one_graph', () => {
  const mod = createModules().tunnel;
  assert.equal(typeof mod.fill.surfaces.rings, 'function');
  assert.equal(mod.fill.surfaces.hex, SURFACES.hex);
  const text = read('tsl/tunnel.js');
  assert.match(text, /SURFACES\[SURFACE_ORDER\[style\]\]/, 'colourOf(style) reads the same surface functions the fill registers');
});

// ---------------------------------------------------------------- pieces

const BIG = Object.freeze({ chamber: 1.25, branch: 1, catwalk: 1, fan: 1.4, gate: 1 });

ok('every_piece_geometry_builds_with_tags_and_the_pieces_on_the_line_keep_the_camera_s_opening', () => {
  const spec = fillOf('tunnel');
  for (const name of pieceNames('tunnel')) {
    const p = spec.pieces[name];
    const g = p.geometry(T);
    const pos = g.attributes.position;
    const uv = g.attributes.uv;
    assert.ok(pos.count > 100 && pos.count % 3 === 0, `${name}: ${pos.count} vertices`);
    assert.equal(uv.count, pos.count, `${name} has a tag per vertex`);
    assert.equal(g.attributes.normal.count, pos.count);
    let lamps = 0;
    for (let i = 0; i < uv.count; i++) if (uv.getX(i) > 0.5) lamps++;
    assert.ok(lamps > 0, `${name} has lamps or blades`);
    if (p.place === 'around') {
      // the tube's floor under the flight is 5 units below the camera's lowest: nothing within 9 units of the line
      let nearest = Infinity;
      const s = p.size?.[1] ?? 1;
      for (let i = 0; i < pos.count; i++) nearest = Math.min(nearest, Math.hypot(pos.getX(i) * s, pos.getY(i) * s));
      assert.ok(nearest >= 9, `${name} keeps ${nearest.toFixed(1)} units clear of the flight line`);
    }
    g.dispose();
  }
});

ok('the_pieces_stay_inside_the_tube_and_the_scale_ranges_hold_the_big_ones_in', () => {
  // a piece reaching further than the tube's far wall would show outside it: every vertex within the ellipse's box plus the rock
  const spec = fillOf('tunnel');
  for (const name of ['chamber', 'branch', 'catwalk', 'gate']) {
    const g = spec.pieces[name].geometry(T);
    const pos = g.attributes.position;
    let x = 0;
    for (let i = 0; i < pos.count; i++) x = Math.max(x, Math.abs(pos.getX(i)) * BIG[name]);
    assert.ok(x <= TUBE.a + 8, `${name} reaches ${x.toFixed(1)} across`);
    g.dispose();
  }
  assert.deepEqual(fillOf('tunnel').pieces.fan.size, [0.9, 1.4]);
});

ok('every_piece_makes_a_material_that_reads_the_palette_and_fades_into_the_dark', () => {
  const { ctx } = makeCtx();
  const spec = fillOf('tunnel');
  for (const name of pieceNames('tunnel')) {
    const m = spec.pieces[name].material(ctx);
    assert.ok(m.colorNode, `${name} has a colour`);
    m.dispose();
  }
  const gate = spec.pieces.gate.material(ctx);
  assert.ok(gate.userData.front, 'the gates\' run is a uniform on their material');
  assert.equal(gate.userData.front.value, -1e9, 'unlit until a run');
  const fan = spec.pieces.fan.material(ctx);
  assert.ok(fan.positionNode, 'the fan turns in the vertex stage');
  assert.ok(spec.pieces.fan.extras && spec.pieces.gate.extras, 'the fan and the gates need the world effects');
});

ok('the_placer_puts_the_five_kinds_and_a_piece_on_the_line_keeps_x_and_y_zero', () => {
  const kinds = {};
  for (let seed = 1; seed < 30; seed++) {
    for (const p of placePieces(seed, 'tunnel', -2000, 400, 0.7)) {
      kinds[p.kind] = (kinds[p.kind] ?? 0) + 1;
      if (fillOf('tunnel').pieces[p.kind].place === 'around') assert.deepEqual([p.x, p.y, p.rot], [0, 0, 0]);
      else assert.ok(Math.hypot(p.x, p.y) >= CLEAR + 6, 'a fan keeps its clearance');
    }
  }
  assert.deepEqual(Object.keys(kinds).sort(), ['branch', 'catwalk', 'chamber', 'fan', 'gate']);
  for (const [k, v] of Object.entries(kinds)) assert.ok(v > 30, `${k} comes up ${v} times`);
  // a fan up on the roof side or the sides, never on the floor
  for (let seed = 1; seed < 30; seed++) {
    for (const p of placePieces(seed, 'tunnel', -2000, 400, 0.7)) if (p.kind === 'fan') assert.ok(p.y > 0, 'a fan hangs above the camera');
  }
  assert.ok(CELL > 0);
});

// ---------------------------------------------------------------- a visit: the surfaces change, pieces and life stand in the window

const visit = (seed = 7, search = '') => {
  globalThis.location = { search };
  const r = rig();
  r.rt.select('tunnel');
  r.rt.build(seed);
  return r;
};
const done = () => { delete globalThis.location; };

ok('a_visit_wires_the_fill_and_starts_on_the_schedule_s_first_run_with_a_blend_to_the_next', () => {
  try {
    const r = visit(7);
    const { ctx } = r;
    assert.ok(ctx.world.fillWire, 'the wall is wired through the kit');
    assert.equal(typeof ctx.world.colour, 'function');
    const first = FILL.runAt(7, 'tunnel', 0, () => 0, { a: 0, b: 0, end: 0 });
    r.rt.update(frame({ z: -10 }));
    assert.equal(ctx.fill.surface.a, first.a, 'the visit starts on the first run');
    const names = new Set();
    for (let z = 0; z > -6000; z -= 64) {
      const s = FILL.surfaceAt(7, 'tunnel', z, 0);
      names.add(s.a);
      names.add(s.b);
    }
    assert.ok(names.size >= 8, `${names.size} of 11 surfaces over 6000 units`);
    assert.equal(r.rt.module.probe().name, SURFACE_ORDER[first.a]);
  } finally { done(); }
});

ok('each_forced_surface_word_starts_the_visit_on_that_surface_alone', () => {
  for (const name of SURFACE_ORDER) {
    try {
      const r = visit(7, `?vg-debug=world:tunnel,tunnel:${name}`);
      r.rt.update(frame({ z: -10 }));
      assert.deepEqual([r.ctx.fill.surface.a, r.ctx.fill.surface.b], [SURFACE_ORDER.indexOf(name), SURFACE_ORDER.indexOf(name)], name);
      assert.equal(r.rt.module.probe().name, name);
    } finally { done(); }
  }
});

ok('fill_off_wears_the_picked_style_alone_as_before_the_fill', () => {
  try {
    const r = visit(7, '?vg-debug=world:tunnel,fill:off');
    assert.equal(r.ctx.world.fillWire, null);
    assert.ok(['rings', 'hex', 'veins', 'data'].includes(r.rt.module.probe().name));
    const r2 = visit(7, '?vg-debug=world:tunnel,fill:off,tunnel:veins');
    assert.equal(r2.rt.module.probe().name, 'veins');
    assert.equal(r2.ctx.world.fillWire, null);
  } finally { done(); }
});

ok('a_visit_places_pieces_in_the_window_one_draw_a_kind_and_density_follows_the_music', () => {
  try {
    const r = visit(7);
    r.rt.update(frame({ z: -300, loud: 0.9, energy: 0.9 }));
    const live = r.ctx.fill.live;
    assert.deepEqual(live.names, ['chamber', 'branch', 'catwalk', 'fan', 'gate']);
    assert.equal(live.root.children.filter((c) => c.name.startsWith('fill-')).length, 5, 'one draw a kind');
    const loud = live.meshes.reduce((a, m) => a + m.count, 0);
    const quiet = visit(7);
    quiet.rt.update(frame({ z: -300, loud: 0, energy: 0 }));
    const few = quiet.ctx.fill.live.meshes.reduce((a, m) => a + m.count, 0);
    assert.ok(loud > few, `a loud passage places more (${loud} against ${few})`);
    // extras off: no fan and no gate
    const lean = visit(7);
    lean.rt.update(frame({ z: -300, loud: 0.9, energy: 0.9, wfx: false }));
    const byName = (x, k) => x.ctx.fill.live.meshes[x.ctx.fill.live.names.indexOf(k)]?.count ?? 0;
    assert.equal(byName(lean, 'fan') + byName(lean, 'gate'), 0);
  } finally { done(); }
});

// ---------------------------------------------------------------- life

const liveMeshes = (r) => Object.fromEntries(r.ctx.fill.live.root.children.map((c) => [c.name, c]));
const live = (m) => {
  let k = 0;
  for (let i = 0; i < m.count; i++) if (m.instanceMatrix.array[i * 16] !== 0) k++;
  return k;
};
const posOf = (m, i) => Array.from(m.instanceMatrix.array.subarray(i * 16 + 12, i * 16 + 15));

ok('the_life_builds_three_pools_under_the_root_and_the_racers_ride_the_wall', () => {
  try {
    const r = visit(7);
    r.rt.update(frame({ z: -100 }));
    r.rt.update(frame({ z: -100 }));
    const m = liveMeshes(r);
    for (const k of ['racers', 'steam', 'sparks']) assert.ok(m[k], k);
    assert.equal(m.racers.count, 24);
    assert.ok(live(m.racers) >= 20, 'a racer at the camera\'s end is shrunk away');
    const axis = r.ctx.terrain.axis;
    assert.ok(axis, 'the tube\'s centre is on the seam');
    for (let i = 0; i < 24; i++) {
      const [x, y, z] = posOf(m.racers, i);
      const ex = (x - r.ctx.terrain.flightX(z) - axis.axisX) / (TUBE.a - 1.2);
      const ey = (y - axis.axisY) / (TUBE.b - 1.2);
      assert.ok(Math.abs(Math.hypot(ex, ey) - 1) < 0.02, `racer ${i} on the wall (${Math.hypot(ex, ey)})`);
      assert.ok(z < -100 + 1 && z > -100 - 400, `racer ${i} ahead of the camera (${z})`);
    }
  } finally { done(); }
});

/** The nearest distance from a point (relative to the tube's centre, `x` across, `y` up) to the section's edge for the shape's
 * weights, and whether the point is inside it: a scan of the edge's angle. */
const edgeOf = (w, x, y) => {
  let best = Infinity;
  let at = 0;
  for (let k = 0; k <= 3600; k++) {
    const phi = -Math.PI + (k / 3600) * Math.PI * 2;
    const sc = SHAPE.sectionScale(w, phi);
    const d = Math.hypot(x - TUBE.a * sc * Math.sin(phi), y - (-TUBE.b * sc * Math.cos(phi)));
    if (d < best) { best = d; at = phi; }
  }
  const sc = SHAPE.sectionScale(w, at);
  const inside = Math.hypot(x / TUBE.a, y / TUBE.b) <= Math.hypot(sc * Math.sin(at), sc * Math.cos(at)) + 1e-6;
  return { dist: best, inside };
};

ok('the_life_sits_on_the_wall_of_every_section_form_within_its_inset', () => {
  const INSET = 1.6; // the life's own insets are 1 to 1.2 units; the scan's nearest edge point and the radial inset differ by a little
  for (const form of SHAPE.FORMS) {
    try {
      const r = visit(7, `?vg-debug=world:tunnel,tubeform:${form}`);
      const seam = r.ctx.terrain;
      for (let i = 0; i < 4; i++) r.rt.update(frame({ z: -100 - i, events: [{ type: 'beat', beat: i * 4, bpm: 120 }] }));
      const m = liveMeshes(r);
      let checked = 0;
      for (const name of ['racers', 'streaks']) {
        for (let i = 0; i < m[name].count; i++) {
          if (m[name].instanceMatrix.array[i * 16] === 0) continue;
          const [x, y, z] = posOf(m[name], i);
          const e = edgeOf(seam.shape.w, x - seam.flightX(z) - seam.axis.axisX, y - seam.axis.axisY);
          assert.ok(e.inside, `${form} ${name} ${i}: inside the section`);
          assert.ok(e.dist <= INSET, `${form} ${name} ${i}: ${e.dist.toFixed(2)} units from the edge (stated inset ${INSET})`);
          checked++;
        }
      }
      assert.ok(checked >= 20, `${form}: ${checked} pieces checked`);
      assert.deepEqual(Array.from(seam.shape.w), SHAPE.FORMS.map((f) => (f === form ? 1 : 0)), 'the word holds the form');
    } finally { done(); }
  }
});

ok('the_streaks_launch_on_beat_events_rush_at_the_camera_and_end_when_the_music_stops', () => {
  try {
    const r = visit(7);
    const seam = r.ctx.terrain;
    const live2 = () => live(liveMeshes(r).streaks);
    for (let i = 0; i < 6; i++) r.rt.update(frame({ z: -100, dt: 0.016 }));
    assert.equal(live2(), 0, 'no events, no streaks');
    r.rt.update(frame({ z: -100, events: [{ type: 'beat', beat: 1, bpm: 120 }] }));
    r.rt.update(frame({ z: -100 }));
    assert.ok(live2() >= 1, `a beat launches streaks (${live2()})`);
    const m = liveMeshes(r).streaks;
    const z0 = posOf(m, Array.from({ length: 24 }, (_, i) => i).find((i) => m.instanceMatrix.array[i * 16] !== 0))[2];
    for (let i = 0; i < 5; i++) r.rt.update(frame({ z: -100, dt: 0.1 }));
    const k = Array.from({ length: 24 }, (_, i) => i).find((i) => m.instanceMatrix.array[i * 16] !== 0);
    assert.ok(k === undefined || posOf(m, k)[2] > z0, 'a streak runs toward the camera');
    // a pause or a mute ends them, and Still launches none
    for (const cues of [{ pause: true }, { mute: true }]) {
      const q = visit(7);
      q.rt.update(frame({ z: -100, events: [{ type: 'beat', beat: 1, bpm: 120 }] }));
      q.rt.update(frame({ z: -100 }));
      assert.ok(live(liveMeshes(q).streaks) >= 1);
      q.rt.update({ ...frame({ z: -100, dt: 0.1 }), cues });
      q.rt.update({ ...frame({ z: -100, dt: 0.1 }), cues });
      assert.equal(live(liveMeshes(q).streaks), 0, `${Object.keys(cues)[0]}: they end`);
    }
    const still = visit(7);
    still.rt.update(frame({ z: -100, level: 0, events: [{ type: 'beat', beat: 1, bpm: 120 }] }));
    still.rt.update(frame({ z: -100, level: 0 }));
    assert.equal(live(liveMeshes(still).streaks), 0, 'Still: none');
    assert.ok(seam.shape && seam.shape.streakOn, 'the shape is the seam\'s');
  } finally { done(); }
});

ok('the_openings_are_patches_of_their_own_that_draw_only_while_shown_and_lie_on_the_wall', () => {
  const INSET = 3.2; // the patch's own 1.2 inside the wall, plus a rib's 1.6 where one crosses it
  const patchOf = (words, z = -100, n = 3) => {
    const r = visit(7, `?vg-debug=world:tunnel,tubeform:hex,${words}`);
    for (let i = 0; i < n; i++) r.rt.update(frame({ z: z - i }));
    return { r, m: liveMeshes(r), seam: r.ctx.terrain };
  };
  const checkOn = (name, m, seam) => {
    const a = m[name].geometry.attributes.position.array;
    let worst = 0;
    for (let i = 0; i < a.length / 3; i++) {
      const e = edgeOf(seam.shape.w, a[i * 3] - seam.flightX(a[i * 3 + 2]) - seam.axis.axisX, a[i * 3 + 1] - seam.axis.axisY);
      assert.ok(e.inside, `${name} vertex ${i}: inside the section`);
      assert.ok(e.dist <= INSET, `${name} vertex ${i}: ${e.dist.toFixed(2)} units from the edge (stated ${INSET})`);
      worst = Math.max(worst, e.dist);
    }
    return worst;
  };
  try {
    // shut: nothing is drawn (the meshes stay in the scene, empty, so the take compiles them)
    const shut = patchOf('tubefork:off,tubewin:off');
    for (const name of ['window-0', 'window-1', 'fork']) {
      assert.ok(shut.m[name], `${name} is in the fill`);
      assert.equal(shut.m[name].count, 0, `${name} shut: nothing drawn`);
    }
    assert.notEqual(shut.m.fork.material, shut.m['window-0'].material, 'a material of their own each');
    // the fork on its word: one patch drawn, on the wall
    const fork = patchOf('tubefork:on,tubewin:off');
    assert.equal(fork.m.fork.count, 1);
    assert.equal(fork.m['window-0'].count + fork.m['window-1'].count, 0);
    const w1 = checkOn('fork', fork.m, fork.seam);
    // a still is one update of the world: the patches are on the wall after it (the fill's own update runs a frame before the world's)
    assert.equal(patchOf('tubefork:on,tubewin:on', -100, 1).m.fork.count, 1, 'one update shows the fork');
    assert.ok(patchOf('tubefork:off,tubewin:on', -100, 1).m['window-0'].count >= 1, 'and the windows');
    // windows on their word: up to two, on the wall
    const win = patchOf('tubefork:off,tubewin:on');
    const shown = win.m['window-0'].count + win.m['window-1'].count;
    assert.ok(shown >= 1 && shown <= 2 && win.m.fork.count === 0, `windows shown: ${shown}`);
    for (const name of ['window-0', 'window-1']) if (win.m[name].count) checkOn(name, win.m, win.seam);
    console.log(`   (fork patch at most ${w1.toFixed(2)} units from the wall's edge)`);
  } finally { done(); }
  // the wall's colour hook carries the ring terms only: no outside view, no portal
  const text = read('tsl/tunnel.js');
  const hook = text.slice(text.indexOf('const makeColour'), text.indexOf('const hooks = []'));
  assert.doesNotMatch(hook, /outsideOf|openK|openA/, 'the wall hook has no opening terms');
  assert.equal((text.match(/outsideOf\(ctx/g) ?? []).length, 2, 'outsideOf is run by the glass surface and the window patch, once each');
});

ok('the_fork_opens_only_on_the_plans_cells_in_the_visit', () => {
  try {
    const r = visit(7);
    const seam = r.ctx.terrain;
    const got = {};
    const cell = {};
    let showing = 0;
    for (let z = -4000; z < 100; z += 53) {
      r.rt.update(frame({ z }));
      SHAPE.forkAt(7, z, got);
      assert.equal(seam.shape.openK[2], got.on ? 1 : 0, `z ${z}`);
      if (!got.on) continue;
      showing++;
      let hit = false;
      for (let c = Math.floor(z / SHAPE.SHAPE.forkCell) - 3; c <= Math.floor(z / SHAPE.SHAPE.forkCell) + 3; c++) hit ||= SHAPE.forkCell(7, c, cell).z === seam.shape.openZ[2];
      assert.ok(hit, `z ${z}: a plan cell's fork`);
    }
    assert.ok(showing > 20, `forks showed (${showing})`);
  } finally { done(); }
});

ok('the_racers_run_with_the_music_clock_and_hold_in_still_and_a_fresh_build_gives_the_same_picture', () => {
  try {
    const run = (level) => {
      const r = visit(7);
      for (let i = 0; i < 30; i++) r.rt.update(frame({ z: -100, level, dt: 0.1 }));
      const m = liveMeshes(r);
      return { r, at: Array.from({ length: 24 }, (_, i) => posOf(m.racers, i)) };
    };
    const full = run(1);
    const still = run(0);
    const moved = full.at.filter((p, i) => Math.abs(p[2] - still.at[i][2]) > 1).length;
    assert.ok(moved >= 14, `the racers have run (${moved} moved)`);
    const hold = run(0);
    assert.deepEqual(hold.at, still.at, 'Still: a fresh build twice is the same picture');
    // and Still holds them where they stand
    const m = liveMeshes(still.r);
    const was = Array.from({ length: 24 }, (_, i) => posOf(m.racers, i));
    for (let i = 0; i < 20; i++) still.r.rt.update(frame({ z: -100, level: 0, dt: 0.1 }));
    // (they keep their depth; across, they follow the tube's centre as it eases back to the flight line)
    assert.deepEqual(Array.from({ length: 24 }, (_, i) => posOf(m.racers, i)[2]), was.map((p) => p[2]));
    // the same, twice with the clock running
    assert.deepEqual(run(1).at, full.at, 'a fresh build twice at full Motion is the same picture');
  } finally { done(); }
});

ok('a_snare_throws_sparks_from_a_nozzle_ahead_and_the_steam_stands_seeded_in_a_still', () => {
  try {
    const r = visit(7);
    r.rt.update(frame({ z: -100 }));
    const m = liveMeshes(r);
    assert.equal(live(m.sparks), 0, 'no sparks before a snare');
    const steam = live(m.steam);
    assert.ok(steam > 4, `the steam shows with no event (${steam} puffs)`);
    r.rt.update(frame({ z: -100, events: [{ type: 'snare', amp: 1 }] }));
    const burst = live(m.sparks);
    assert.equal(burst, 6, 'a burst of six');
    const [x, y, z] = posOf(m.sparks, 0);
    assert.ok(z < -100 - 20 && z > -100 - 160, `thrown from a nozzle ahead (${z})`);
    for (let i = 0; i < 40; i++) r.rt.update(frame({ z: -100, dt: 0.05 }));
    assert.equal(live(m.sparks), 0, 'they are gone with their life');
    // no sparks while paused or muted, none in Still
    const quiet = visit(7);
    quiet.rt.update(frame({ z: -100, level: 0, events: [{ type: 'snare', amp: 1 }] }));
    assert.equal(live(liveMeshes(quiet).sparks), 0);
    const muted = visit(7);
    muted.rt.update({ ...frame({ z: -100, events: [{ type: 'snare', amp: 1 }] }), cues: { mute: true } });
    assert.equal(live(liveMeshes(muted).sparks), 0);
    assert.ok(Number.isFinite(x + y));
    // the steam of a still is the seed's
    const a = visit(7);
    a.rt.update(frame({ z: -100, level: 0 }));
    const b = visit(7);
    b.rt.update(frame({ z: -100, level: 0 }));
    assert.deepEqual(Array.from(liveMeshes(a).steam.instanceMatrix.array), Array.from(liveMeshes(b).steam.instanceMatrix.array));
  } finally { done(); }
});

ok('a_beat_sends_the_gates_run_down_the_flight_it_parks_after_the_window_and_nothing_fires_silent_paused_or_in_still', () => {
  try {
    const r = visit(7);
    const gate = r.ctx.fill.live.meshes[r.ctx.fill.live.names.indexOf('gate')].material.userData.front;
    r.rt.update(frame({ z: -100 }));
    assert.equal(gate.value, -1e9, 'no run without a beat');
    r.rt.update(frame({ z: -100, events: [{ type: 'beat', beat: 1, bpm: 120 }] }));
    assert.equal(gate.value, -110, 'the front starts at the camera');
    r.rt.update(frame({ z: -100, dt: 0.1 }));
    assert.ok(gate.value < -110 - 40, `and runs ahead (${gate.value})`);
    // a beat in the middle of a run starts nothing new
    const mid = gate.value;
    r.rt.update(frame({ z: -100, dt: 0.1, events: [{ type: 'beat', beat: 2, bpm: 120 }] }));
    assert.ok(gate.value < mid && gate.value > mid - 60, `a beat inside a run does not restart it (${gate.value})`);
    // the front keeps running past the window and parks: no gate holds a glow with nothing firing
    let parkedAt = -1;
    for (let i = 0; i < 80 && parkedAt < 0; i++) {
      r.rt.update(frame({ z: -100, dt: 0.1 }));
      if (gate.value === -1e9) parkedAt = i;
    }
    assert.ok(parkedAt > 0, 'the run parks once it is thousands of units on');
    r.rt.update(frame({ z: -100, dt: 0.1, events: [{ type: 'beat', beat: 3, bpm: 120 }] }));
    assert.equal(gate.value, -110, 'the next beat past the run starts a new one');
    // a run that is on when the music is muted or paused still runs out and parks
    for (const [label, cues] of [['muted', { mute: true }], ['paused', { pause: true }]]) {
      const q = visit(7);
      const g = q.ctx.fill.live.meshes[q.ctx.fill.live.names.indexOf('gate')].material.userData.front;
      q.rt.update(frame({ z: -100, events: [{ type: 'beat', beat: 1, bpm: 120 }] }));
      assert.equal(g.value, -110);
      for (let i = 0; i < 80; i++) q.rt.update({ ...frame({ z: -100, dt: 0.1 }), cues });
      assert.equal(g.value, -1e9, `${label}: the run ran out and parked`);
    }
    for (const [label, over] of [['still', { level: 0 }], ['paused', null], ['muted', null]]) {
      const q = visit(7);
      const g = q.ctx.fill.live.meshes[q.ctx.fill.live.names.indexOf('gate')].material.userData.front;
      const f = frame({ z: -100, events: [{ type: 'beat', beat: 1, bpm: 120 }], ...(over ?? {}) });
      if (label === 'paused') f.cues = { pause: true };
      if (label === 'muted') f.cues = { mute: true };
      q.rt.update(f);
      assert.equal(g.value, -1e9, `${label}: nothing fires`);
    }
  } finally { done(); }
});

ok('the_fan_turns_with_the_level_and_the_bass_and_holds_in_still_muted_and_paused', () => {
  try {
    const angleOf = (r) => r.ctx.fill.live.meshes[r.ctx.fill.live.names.indexOf('fan')].material.userData.spin;
    const run = (over, cues = {}, bass = 0.5) => {
      const r = visit(7);
      for (let i = 0; i < 10; i++) {
        const f = frame({ z: -100, dt: 0.1, ...over });
        f.u.bass = bass;
        f.cues = cues;
        r.rt.update(f);
      }
      return angleOf(r).value;
    };
    const full = run({});
    assert.ok(full > 2, `the fan turns (${full})`);
    assert.ok(run({}, {}, 1) > full, 'quicker with the bass');
    assert.equal(run({ level: 0 }), 0, 'Still holds it');
    assert.equal(run({ level: 0 }, {}, 1), 0, 'and the bass does not move it at Still');
    assert.equal(run({}, { mute: true }), 0, 'muted holds it');
    assert.equal(run({}, { pause: true }), 0, 'paused holds it');
  } finally { done(); }
});

ok('the_racers_and_the_steam_hold_while_muted_or_paused', () => {
  try {
    const at = (cues) => {
      const r = visit(7);
      r.rt.update(frame({ z: -100 }));
      const m = liveMeshes(r);
      const was = [Array.from(m.racers.instanceMatrix.array), Array.from(m.steam.instanceMatrix.array)];
      for (let i = 0; i < 30; i++) r.rt.update({ ...frame({ z: -100, dt: 0.1 }), cues });
      const z = (a) => a.filter((_, k) => k % 16 === 14);
      return { was: was.map(z), now: [m.racers, m.steam].map((x) => z(Array.from(x.instanceMatrix.array))) };
    };
    const run = at({});
    assert.notDeepEqual(run.now[0], run.was[0], 'running: the racers move');
    for (const cues of [{ mute: true }, { pause: true }]) {
      const q = at(cues);
      assert.deepEqual(q.now, q.was, `${Object.keys(cues)[0]}: racers and steam stand`);
    }
  } finally { done(); }
});

ok('the_lives_steps_allocate_nothing_and_the_fill_is_pure', () => {
  const text = read('worlds/fill/tunnel.js').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(text, /Math\.random|Date\.now|performance\.now|new Date/);
  const bodyOf = (head, from = 0) => {
    const at = text.indexOf(head, from);
    assert.ok(at >= 0, head);
    let depth = 0;
    let i = text.indexOf('{', at);
    const start = i;
    for (; i < text.length; i++) {
      if (text[i] === '{') depth++;
      if (text[i] === '}' && --depth === 0) break;
    }
    return text.slice(start, i + 1);
  };
  const bodies = [];
  let from = 0;
  bodies.push(bodyOf('update(ctx) {'));
  for (let k = 0; k < 4; k++) {
    from = text.indexOf('update(ctx, frame, kit) {', from);
    assert.ok(from >= 0);
    bodies.push(bodyOf('update(ctx, frame, kit) {', from));
    from += 10;
  }
  bodies.push(bodyOf('function place(seam)'), bodyOf('function onWall'), bodyOf('function put'), bodyOf('function clockOf'), bodyOf('const hash2 = (a, b) => {'));
  for (const body of bodies) {
    assert.doesNotMatch(body, /\bnew\b|function\b|[=(,]\s*[[{]|return\s*[[{]|\.slice\(|\.map\(|\.filter\(|\.concat\(|\[\.\.\.|\.keys\(|\.entries\(|`|for \(const/, 'a step allocates');
    assert.doesNotMatch(body, /=>/, 'no closure in a step');
  }
});

ok('the_five_pieces_have_distinct_geometry_and_the_seven_lives_are_named', () => {
  const spec = fillOf('tunnel');
  assert.deepEqual(spec.life.map((f) => f().name), ['racers', 'vents', 'gates', 'fans', 'streaks', 'section', 'openings']);
  const counts = new Set();
  for (const name of pieceNames('tunnel')) {
    const g = spec.pieces[name].geometry(T);
    counts.add(g.attributes.position.count);
    g.dispose();
  }
  assert.equal(counts.size, 5, 'five different shapes');
});

// ---------------------------------------------------------------- made ahead, taken, dropped, jumped

/** Wrap what a prepared record holds so each resource counts its frees. */
function watchRoot(root, tally, tag) {
  root.traverse((o) => {
    if (o === root) return;
    for (const res of [o, o.geometry, o.material]) {
      if (!res || res.__watched) continue;
      res.__watched = true;
      tally.set(res, 0);
      const was = res.dispose?.bind(res);
      res.dispose = () => { tally.set(res, (tally.get(res) ?? 0) + 1); was?.(); };
      res.__tag = tag;
    }
  });
}

await okLater('the_fill_is_made_ahead_on_the_real_record_taken_with_no_build_and_a_drop_frees_only_its_own', async () => {
  globalThis.location = { search: '' };
  try {
    const r = rig();
    const { ctx, rt } = r;
    // count the builds of every piece's geometry
    const spec = fillOf('tunnel');
    const real = {};
    let geoBuilds = 0;
    for (const k of pieceNames('tunnel')) {
      real[k] = spec.pieces[k].geometry;
      spec.pieces[k].geometry = (TT) => { geoBuilds++; return real[k](TT); };
    }
    try {
      const calls = [];
      const prepare = ctx.fill.prepare;
      ctx.fill.prepare = (...a) => { const rec = prepare(...a); calls.push(rec); return rec; };
      const WF = frame({ z: 0, loud: 0.7, energy: 0.7 });
      rt.prepare('tunnel', 7, WF);
      assert.equal(calls.length, 1, 'the real record called the kit\'s prepare once');
      const rec = calls[0];
      assert.ok(rec && rec.rec.shown, 'the fill is prepared');
      assert.equal(rec.rec.meshes.length, 5, 'its five kinds are on the stage');
      assert.equal(r.log.length, 1, 'the compile sees the stage');
      assert.deepEqual(r.hidden, [], 'every object of the stage is visible when the compile runs (a hidden one would be skipped by it)');
      const stagedKinds = rec.root.children.map((c) => c.name).sort();
      assert.deepEqual(stagedKinds, ['fill-branch', 'fill-catwalk', 'fill-chamber', 'fill-fan', 'fill-gate', 'fork', 'racers', 'sparks', 'steam', 'streaks', 'window-0', 'window-1']);
      const built = geoBuilds;
      assert.equal(built, 5);
      r.gate.open();
      await settle();
      rt.select('tunnel');
      rt.build(7);
      assert.equal(geoBuilds, built, 'builds at the take: 0');
      assert.equal(ctx.fill.live.root, rec.root, 'the prepared root is the live one');
      assert.equal(ctx.scene.children.includes(rec.root), true);
      assert.equal(rec.root.parent, ctx.scene);
      // the second prepare, for another seed, dropped: frees only its own build
      rt.update(frame({ z: -50 }));
      const tally = new Map();
      watchRoot(ctx.fill.live.root, tally, 'live');
      const liveRes = [...tally.keys()];
      rt.prepare('tunnel', 8, frame({ z: -50 }));
      // the world on show is the tunnel: not prepared (same module), so nothing was made
      assert.equal(calls.length, 1);
      rt.prepare('grid', 9, frame({ z: -50 }));
      rt.prepare(null);
      await settle();
      for (const res of liveRes) assert.equal(tally.get(res) ?? 0, 0, 'the live build lost nothing');
    } finally {
      for (const k of pieceNames('tunnel')) spec.pieces[k].geometry = real[k];
    }
  } finally { done(); }
});

await okLater('a_dropped_prepare_of_the_tunnel_frees_each_of_its_resources_once_and_late_never_the_live_one_s', async () => {
  globalThis.location = { search: '' };
  try {
    const r = rig();
    const { ctx, rt } = r;
    // the world on show is the grid (it has its own fill), the tunnel is made ahead and dropped
    rt.select('grid');
    rt.build(3);
    const gridLive = ctx.fill.live;
    assert.ok(gridLive, 'the grid has a live fill');
    const gridTally = new Map();
    watchRoot(gridLive.root, gridTally, 'grid');
    const gridRes = [...gridTally.keys()];
    const calls = [];
    const prepare = ctx.fill.prepare;
    ctx.fill.prepare = (...a) => { const rec = prepare(...a); calls.push(rec); return rec; };
    rt.prepare('tunnel', 7, frame({ z: 0 }));
    const rec = calls[0];
    assert.ok(rec, 'prepared');
    const tally = new Map();
    watchRoot(rec.root, tally, 'ahead');
    const own = [...tally.keys()];
    assert.ok(own.length >= 3 * 8, `${own.length} resources`);
    rt.prepare(null);
    for (const res of own) assert.equal(tally.get(res) ?? 0, 0, 'nothing freed at the drop: the compile still reads them');
    r.gate.open();
    await settle();
    for (const res of own) assert.equal(tally.get(res), 1, 'each freed exactly once after the compile');
    assert.ok(ctx.fill.live === gridLive, 'the grid\'s record is still the live one');
    for (const res of gridRes) assert.ok((gridTally.get(res) ?? 0) === 0, 'none of the live grid fill\'s resources was freed');
  } finally { done(); }
});

await okLater('a_world_jump_into_and_out_of_the_tunnel_builds_and_frees_the_fill_and_resets_the_hooks', async () => {
  globalThis.location = { search: '' };
  try {
    const r = rig();
    const { ctx, rt } = r;
    for (let round = 0; round < 3; round++) {
      rt.select('tunnel');
      rt.build(5 + round);
      rt.update(frame({ z: -80, dt: 0.1 }));
      const liveFill = ctx.fill.live;
      assert.ok(liveFill, `round ${round}: a fill`);
      assert.equal(liveFill.meshes.length, 5);
      assert.equal(ctx.terrain.tube, TUBE);
      assert.ok(ctx.terrain.axis);
      assert.ok(ctx.world.fillWire);
      const tally = new Map();
      watchRoot(liveFill.root, tally, 'live');
      const res = [...tally.keys()];
      rt.select('ground');
      rt.build(5 + round);
      assert.ok(ctx.fill.live === null, 'out: no fill');
      assert.equal(ctx.world.fillWire, null);
      assert.equal(ctx.terrain.tube, null);
      assert.equal(ctx.terrain.axis, null);
      assert.equal(ctx.scene.children.length, 0, 'out: the fill left the scene');
      for (const x of res) assert.equal(tally.get(x), 1, 'out: every resource freed once');
    }
    // straight tunnel to tunnel (a new seed): the old fill freed once, a new one built
    rt.select('tunnel');
    rt.build(1);
    const first = ctx.fill.live;
    rt.select('tunnel');
    rt.build(2);
    assert.notEqual(ctx.fill.live, first);
    assert.equal(first.freed, true);
    assert.equal(ctx.scene.children.length, 1);
  } finally { done(); }
});

ok('the_liquid_wobble_is_gated_by_the_build_s_wired_flag_so_fill_off_never_reads_stale_run_uniforms', () => {
  assert.match(read('tsl/tunnel.js'), /mix\(here, next, k\)\.mul\(wired\)/, 'the wobble is multiplied by the flag');
  assert.match(read('worlds/tunnel.js'), /nodes\.setWired\(visit\.wired\)/, 'every build sets it from the pick');
});

ok('a_hook_a_life_sets_is_by_assignment_on_the_given_context_only', () => {
  const text = read('worlds/fill/tunnel.js');
  assert.doesNotMatch(text, /ctx\.(land|chain|gpu)\.\w+\s*\(/, 'no method on the live land, chain or gpu');
  assert.doesNotMatch(text, /\.world\.\w+\s*=/, 'the fill sets no world hook');
  const world = read('worlds/tunnel.js');
  assert.match(world, /seam\.axis = null; \/\/ 0\.44\.0 4\.2 hook/, 'the seam hook is put back');
});

// the live world keeps its own terrain and fill when another world's fill is made ahead beside it and dropped
await okLater('a_prepare_never_writes_the_live_terrain_and_a_prepare_beside_a_live_fill_frees_only_its_own', async () => {
  globalThis.location = { search: '' };
  const realGrid = fillOf('grid');
  try {
    // the tunnel's seam hook: grid on show, the tunnel made ahead and dropped, then taken, then left
    const a = rig();
    a.rt.select('grid');
    a.rt.build(3);
    const terrain = a.ctx.terrain;
    a.rt.prepare('tunnel', 7, frame({ z: -50 }));
    assert.equal(Object.hasOwn(terrain, 'axis'), false, 'a prepare sets no axis on the live terrain');
    assert.equal(Object.hasOwn(terrain, 'tube'), false, 'nor the tube');
    a.rt.prepare(null);
    a.gate.open();
    await settle();
    assert.equal(terrain.axis ?? null, null, 'a dropped prepare leaves the live terrain alone');
    assert.equal(terrain.tube ?? null, null);
    a.rt.prepare('tunnel', 7, frame({ z: -50 }));
    a.rt.select('tunnel');
    a.rt.build(7);
    a.rt.update(frame({ z: -60 }));
    assert.ok(terrain.axis && typeof terrain.axis.step === 'function', 'the take puts the module\'s axis on the live terrain');
    a.rt.prepare('grid', 9, frame({ z: -70 }));
    a.rt.select('grid');
    a.rt.build(9);
    assert.equal(terrain.axis, null, 'leaving the tunnel clears it');
    // a live fill (the tunnel) and a dropped fill (another world's, a one-piece test fill) at once: counted per root
    const test = FILL.registerFill('grid', {
      surfaces: {},
      pieces: { box: { geometry: (TT) => new TT.BoxGeometry(1, 1, 1), material: (c) => new c.T.MeshBasicNodeMaterial(), weight: 1, radius: 1, size: [1, 1], place: 'around', spin: false } },
      life: [],
    });
    const w = makeCtx();
    const modules = createModules();
    modules.grid = { ...modules.grid, fill: test };
    const rt = createWorldRuntime(w.ctx, { ...modules });
    rt.select('tunnel');
    rt.build(5);
    rt.update(frame({ z: -80, dt: 0.1 }));
    const liveFill = w.ctx.fill.live;
    const axis = w.ctx.terrain.axis;
    assert.ok(liveFill && axis);
    const liveTally = new Map();
    watchRoot(liveFill.root, liveTally, 'live');
    const calls = [];
    const prepare = w.ctx.fill.prepare;
    w.ctx.fill.prepare = (...x) => { const rec = prepare(...x); calls.push(rec); return rec; };
    rt.prepare('grid', 9, frame({ z: -80 }));
    assert.equal(calls.length, 1, 'the grid\'s test fill is made ahead');
    const aheadTally = new Map();
    watchRoot(calls[0].root, aheadTally, 'ahead');
    assert.ok(aheadTally.size >= 3, `${aheadTally.size} resources of its own`);
    rt.prepare(null);
    for (const x of aheadTally.keys()) assert.equal(aheadTally.get(x), 0, 'nothing freed at the drop');
    w.gate.open();
    await settle();
    for (const x of aheadTally.keys()) assert.equal(aheadTally.get(x), 1, 'the dropped fill freed each resource once, late');
    for (const x of liveTally.keys()) assert.equal(liveTally.get(x), 0, 'the live fill lost nothing');
    assert.ok(w.ctx.fill.live === liveFill, 'the live record is the same one');
    assert.equal(w.ctx.terrain.axis, axis, 'and the live terrain keeps the tunnel\'s axis');
  } finally {
    // the test fill replaced 4.4's real grid spec in the module-wide registry: put it back
    if (realGrid) FILL.registerFill('grid', realGrid);
    done();
  }
});

await okLater('a_fill_made_ahead_with_the_effects_off_gets_its_gates_and_fans_when_the_effects_come_on', async () => {
  globalThis.location = { search: '' };
  try {
    const r = rig();
    const { ctx, rt } = r;
    rt.prepare('tunnel', 7, frame({ wfx: false }));
    r.gate.open();
    await settle();
    rt.select('tunnel');
    rt.build(7);
    const rec = ctx.fill.live;
    assert.ok(!rec.root.children.some((c) => c.name === 'fill-gate' || c.name === 'fill-fan'), 'no gate or fan while the effects are off');
    for (let i = 0; i < 6; i++) rt.update(frame({ z: -100 - 5 * i }));
    await settle();
    const gate = rec.root.children.find((c) => c.name === 'fill-gate');
    const fan = rec.root.children.find((c) => c.name === 'fill-fan');
    assert.ok(gate && fan, 'both pieces joined the fill');
    rt.update(frame({ z: -200, events: [{ type: 'beat', beat: 1, bpm: 120 }] }));
    assert.equal(gate.material.userData.front.value, -210, 'a beat sends the front down the late gates');
    const a = fan.material.userData.spin.value;
    rt.update(frame({ z: -200, dt: 0.1 }));
    assert.notEqual(fan.material.userData.spin.value, a, 'the late fan turns');
  } finally { done(); }
});

ok('the_gates_lamps_follow_the_section_of_every_form_within_a_stated_inset_of_its_edge', () => {
  // the weights tried: each form, and the half way points of the morphs between them
  const weights = [];
  for (let i = 0; i < 4; i++) weights.push([0, 1, 2, 3].map((k) => (k === i ? 1 : 0)));
  for (const [i, j] of [[0, 1], [1, 2], [2, 3], [3, 0], [1, 3]]) weights.push([0, 1, 2, 3].map((k) => (k === i || k === j ? 0.5 : 0)));
  const p = [0, 0];
  let least = 9;
  let most = -9;
  for (const w of weights) {
    for (let k = 0; k < GATE.lamps; k++) {
      const t = (k * Math.PI * 2) / GATE.lamps;
      around(w, GATE.a * Math.cos(t), GATE.y + GATE.b * Math.sin(t), p);
      const phi = Math.atan2(p[0], -(p[1] - GATE.y));
      const s = SHAPE.sectionScale(w, phi);
      // the section's edge along this lamp's direction from the axis (the ellipse scaled by the reach), no relief
      const edge = s / Math.hypot(Math.sin(phi) / TUBE.a, Math.cos(phi) / TUBE.b);
      const inset = edge - Math.hypot(p[0], p[1] - GATE.y);
      least = Math.min(least, inset);
      most = Math.max(most, inset);
    }
  }
  // the round gate's own state (a lamp 0.5 over at the floor, 3 inside at the sides) holds in every form
  assert.ok(least >= -0.6 && most <= 3.2, `lamp centres sit between ${least.toFixed(2)} and ${most.toFixed(2)} units inside the edge`);
  console.log(`   (lamp centres ${least.toFixed(2)} to ${most.toFixed(2)} units inside the edge over ${weights.length} section weights)`);
  // without the scaling the flat forms swallow the ring: the inset runs to minus several units
  const flat = weights[1];
  const raw = [GATE.a * Math.cos(Math.PI), GATE.y + GATE.b * Math.sin(Math.PI)];
  const phi = Math.atan2(raw[0], -(raw[1] - GATE.y));
  const edge = SHAPE.sectionScale(flat, phi) / Math.hypot(Math.sin(phi) / TUBE.a, Math.cos(phi) / TUBE.b);
  assert.ok(edge - Math.hypot(raw[0], raw[1] - GATE.y) < -2, 'the unscaled ring sinks into the square\'s flat');
  // the pieces' materials carry the scaling in their vertex stage (the `around` kinds), the others none
  const { ctx } = makeCtx();
  for (const name of ['chamber', 'branch', 'catwalk', 'gate']) {
    const m = fillOf('tunnel').pieces[name].material(ctx);
    assert.ok(fillOf('tunnel').pieces[name].place === 'around' && m.positionNode, `${name} is placed around and follows the section in its vertex stage`);
    m.dispose();
  }
});

// ---------------------------------------------------------------- vertex stages of the instanced pieces

/** Every node a graph is made of. */
const nodesOf = (root) => {
  const seen = new Set();
  root.traverse((x) => seen.add(x));
  return seen;
};

/** A vertex stage of an instanced mesh must read the piece's own space (`positionGeometry`): `positionLocal` is already the
 * instance's place there, so a move made about the piece's axis would be made about the world's origin. The result goes through
 * the instance's matrix. */
const readsOwnSpace = (m) => {
  const g = nodesOf(m.positionNode);
  return {
    local: g.has(S.positionLocal),
    geometry: g.has(S.positionGeometry),
    matrix: [...g].some((x) => x.property === 'instanceMatrix'),
  };
};

ok('the_gates_follow_the_section_and_the_fans_turn_in_the_pieces_own_space_then_take_the_instance_matrix', () => {
  const { ctx } = makeCtx();
  for (const name of ['chamber', 'branch', 'catwalk', 'gate', 'fan']) {
    const m = fillOf('tunnel').pieces[name].material(ctx);
    const r = readsOwnSpace(m);
    assert.ok(r.geometry && !r.local, `${name}'s vertex stage reads positionGeometry and not the instance-placed positionLocal`);
    assert.ok(r.matrix, `${name}'s vertex stage ends in the instance's matrix`);
    m.dispose();
  }
});

ok('the_streaks_taper_and_light_from_the_boxes_own_length_then_take_the_instance_matrix', () => {
  try {
    const r = visit(7);
    const m = liveMeshes(r).streaks.material;
    const g = readsOwnSpace(m);
    assert.ok(g.geometry && !g.local && g.matrix, 'the streak places its vertices from positionGeometry through the instance matrix');
    assert.ok(!nodesOf(m.colorNode).has(S.positionLocal), 'the streak\'s light along its length reads the box, not the world');
  } finally { done(); }
});

ok('the_windows_forks_and_pieces_share_the_wall\'s_light_and_extras_so_still_stops_their_pulse', () => {
  const { ctx } = makeCtx();
  const nodes = createTunnelNodes(ctx, TUBE);
  const w = windowMaterial(ctx);
  const f = forkMaterial(ctx);
  const piece = fillOf('tunnel').pieces.chamber.material(ctx);
  for (const [name, m] of [['window', w], ['fork', f.material], ['chamber', piece]]) {
    const g = nodesOf(m.colorNode);
    assert.ok(g.has(nodes.light), `${name} reads the tunnel's light`);
    assert.ok(g.has(nodes.extras), `${name} reads the tunnel's extras`);
  }
});

ok('a_new_runtime_starts_the_sponge_governor_unheld_and_the_budget_read_fresh', () => {
  SPONGE.governor.reset();
  SPONGE.governor.feed(60, 0.5, 7200);
  SPONGE.governor.feed(60, 0.5, 7200 + 31);
  assert.equal(SPONGE.governor.held(7300), true, 'the weak page trips the governor late in a mount');
  SPONGE.SEEN.t = 7300;
  SPONGE.SEEN.back = 0.4;
  const { ctx } = makeCtx();
  createWorldRuntime(ctx, { ...createModules() });
  assert.equal(SPONGE.governor.held(0), false, 'the next mount (its clock from 0) is not held');
  assert.equal(SPONGE.governor.held(10), false);
  assert.equal(SPONGE.SEEN.back, 1);
  assert.equal(SPONGE.SEEN.t, 0);
});

await okLater('a_second_and_third_tunnel_visit_made_ahead_pulse_no_more_than_the_first_at_still', async () => {
  globalThis.location = { search: '' };
  try {
    const r = rig();
    const { ctx, rt } = r;
    r.gate.open();
    for (let visitNo = 0; visitNo < 3; visitNo++) {
      rt.prepare('tunnel', 7 + visitNo, frame({ z: 0 }));
      await settle();
      rt.select('tunnel');
      rt.build(7 + visitNo);
      rt.update(frame({ z: -50, level: 0 }));
      rt.update(frame({ z: -50, level: 0 }));
      const root = ctx.fill.live.root;
      const lights = lightsOf(ctx).light;
      assert.equal(lights.value, 0, `visit ${visitNo + 1}: the mount's light is 0 at Still`);
      for (const name of ['fill-chamber', 'window-0', 'fork']) {
        const m = root.children.find((c) => c.name === name).material;
        assert.ok(nodesOf(m.colorNode).has(lights), `visit ${visitNo + 1}: ${name} reads the mount's light uniform, the one the world writes`);
      }
      rt.select('ground');
      rt.build(3);
      rt.update(frame({ z: -50 }));
    }
  } finally { done(); }
});

console.log(`${n} ok`);
