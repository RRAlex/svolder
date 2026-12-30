/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the tunnel's fill (themes/voidgarden/worlds/fill/tunnel.js, tsl/tunnel.js's surfaces, worlds/tunnel.js's
// wiring): twelve surfaces and five set pieces built with the vendored three.js and TSL (nodes made, no GPU), the life's
// pools and clock, and the fill's hand-over through the real worlds/index.js record: made ahead, taken without a build,
// a dropped one frees only its own, a world jump into and out of the tunnel.
// Run: node voidgarden-fill-tunnel.mjs [part of a case's name].
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allocations, blockOf, helperBody } from './fixtures/alloc-scan.mjs';
import { tubeWords } from './fixtures/stand-ins.mjs';
import { cases, n } from './tally.mjs';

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
const { voiceOf } = await import(`${WEB}tsl/tunnel-bodies.js`);
const SHAPE = await import(`${WEB}worlds/tunnel-shape.js`);
const { JETS, RAILS } = await import(`${WEB}worlds/fill/tunnel.js`);
const { ROW, placeOf } = await import(`${WEB}worlds/tunnel-row.js`);
const { rowOf } = await import(`${WEB}tsl/tunnel-row.js`);
const { END_AT } = await import(`${WEB}tsl/tunnel-ends.js`);

const { CLEAR, CELL, fillOf, surfaceNames, pieceNames, surfaceWord, pieceWord, placePieces } = FILL;

const only = process.argv[2];
const { ok, okLater } = cases(only);
const read = (f) => readFileSync(new URL(WEB + f, import.meta.url), 'utf8');
const settle = () => new Promise((resolve) => { setImmediate(resolve); });

// ---------------------------------------------------------------- a context with the real three.js and TSL

const { uniforms, own } = tubeWords(T, S);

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
    scene, camera: new T.PerspectiveCamera(), gpu: { compile: (sc) => { log.push(sc.children.length); sc.traverse((o) => { if (!o.visible) hidden.push(o.name || o.type); }); return pending; } }, lib: { own: () => own, tones: () => ({ ...own, drop() {} }) },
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

ok('the_tunnel_registers_twelve_surfaces_and_five_pieces_and_no_test_fill', () => {
  assert.deepEqual(surfaceNames('tunnel'), [...SURFACE_ORDER]);
  assert.equal(surfaceNames('tunnel').length, 12);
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
    tri: S.vec3(0.5, 1, 0.5), accent: S.vec3(1, 0.2, 0.4), P, dist: S.float(40), lit: () => S.vec2(1, 0), shine: ({ alb }) => alb, turn: S.float(3),
  };
  const seen = new Set();
  for (const name of SURFACE_ORDER) {
    const node = SURFACES[name](ctx, uvw);
    assert.ok(node && typeof node.getNodeType === 'function', `${name} is a node`);
    // a surface is a vec3 colour
    seen.add(SURFACES[name].toString());
  }
  assert.equal(seen.size, 12, 'twelve different bodies');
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

ok('every_piece_stands_round_the_line_as_one_indexed_geometry_with_its_lamps', () => {
  // (where its segments stand on the wall: voidgarden-tunnel-ends.mjs)
  const spec = fillOf('tunnel');
  for (const name of pieceNames('tunnel')) {
    const p = spec.pieces[name];
    assert.deepEqual([p.place, p.size, p.spin], ['around', [1, 1], false], `${name} is laid on the wall, never turned or scaled`);
    const g = p.geometry(T);
    const { position, uv } = g.attributes;
    assert.ok(position.count > 100 && g.index.count % 3 === 0, `${name}: ${position.count} vertices`);
    assert.equal(uv.count, position.count, `${name} has a part per vertex`);
    let lamps = 0;
    for (let i = 0; i < uv.count; i++) if (uv.getX(i) > 0.5) lamps++;
    assert.ok(lamps > 0 || name === 'fan', `${name} has lamps`);
    g.dispose();
  }
});

ok('every_piece_makes_a_material_that_reads_the_palette_and_fades_into_the_dark', () => {
  const { ctx } = makeCtx();
  const spec = fillOf('tunnel');
  for (const name of pieceNames('tunnel')) {
    const m = spec.pieces[name].material(ctx);
    assert.ok(m.colorNode, `${name} has a colour`);
    m.dispose();
  }
  const fan = spec.pieces.fan.material(ctx);
  assert.ok(fan.positionNode, 'the fan stands and turns in the vertex stage');
  assert.ok(spec.pieces.fan.extras && spec.pieces.gate.extras, 'the fan and the gates need the world effects');
});

ok('the_placer_puts_the_five_kinds_on_the_line', () => {
  const kinds = {};
  for (let seed = 1; seed < 30; seed++) {
    for (const p of placePieces(seed, 'tunnel', -2000, 400, 0.7)) {
      kinds[p.kind] = (kinds[p.kind] ?? 0) + 1;
      assert.deepEqual([p.x, p.y, p.rot], [0, 0, 0]);
    }
  }
  assert.deepEqual(Object.keys(kinds).sort(), ['branch', 'catwalk', 'chamber', 'fan', 'gate']);
  for (const [k, v] of Object.entries(kinds)) assert.ok(v > 30, `${k} comes up ${v} times`);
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
    assert.ok(names.size >= 8, `${names.size} of 12 surfaces over 6000 units`);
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

ok('the_life_builds_its_pools_under_the_root_and_the_lamps_lie_in_the_cells_of_the_row_ahead', () => {
  try {
    const r = visit(7);
    r.rt.update(frame({ z: -100, loud: 1 }));
    const m = liveMeshes(r);
    for (const k of ['rails', 'steam', 'sparks', 'streaks']) assert.ok(m[k], k);
    assert.equal(m.rails.count, RAILS.cells * RAILS.lanes.length);
    assert.equal(live(m.rails), m.rails.count, 'loud: every row of lamps');
    const cellsSeen = new Set();
    for (let i = 0; i < m.rails.count; i++) {
      const [round, whose, z] = posOf(m.rails, i);
      assert.ok(RAILS.lanes.some(([at, who]) => Math.abs(at - round) < 1e-6 && who === whose), `${round}, ${whose}`);
      assert.ok(Math.abs(((-z / ROW.unit) % 1) - 0.5) < 1e-6, `in the middle of its cell (${z})`);
      cellsSeen.add(placeOf(z));
    }
    assert.equal(cellsSeen.size, ROW.cells, 'a lamp for every place of the row');
    // a quiet stretch has one row, and what stands keeps what it came up with
    r.rt.update(frame({ z: -100, loud: 0 }));
    assert.equal(live(m.rails), m.rails.count, 'nothing goes in sight');
    for (let z = -100; z > -500; z -= 20) r.rt.update(frame({ z, loud: 0 }));
    assert.equal(live(m.rails), RAILS.cells, 'quiet: one row');
    assert.ok(Math.min(...Array.from({ length: m.rails.count }, (_, i) => posOf(m.rails, i)[2])) < -480 - END_AT - 24, 'out to behind the round at the end');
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

ok('a_clear_sheet_with_two_sides_is_drawn_in_one_pass', () => {
  const m = visit(7);
  try {
    m.ctx.fill.live.root.traverse((o) => {
      const { transparent, side, forceSinglePass } = o.material ?? {};
      if (transparent && side === T.DoubleSide) assert.equal(forceSinglePass, true, o.name);
    });
  } finally { done(); }
});

ok('the_life_sits_on_the_wall_of_every_section_form_within_its_inset', () => {
  const INSET = 1.6; // the life's own insets are 1 to 1.2 units; the scan's nearest edge point and the radial inset differ by a little
  for (const form of SHAPE.FORMS) {
    try {
      const r = visit(7, `?vg-debug=world:tunnel,tubeform:${form}`);
      const seam = r.ctx.terrain;
      for (let i = 0; i < 4; i++) r.rt.update(frame({ z: -100 - i, events: [{ type: 'beat', beat: i * 4, bpm: 120 }] }));
      const m = liveMeshes(r);
      let checked = 0;
      for (const name of ['steam', 'streaks']) {
        for (let i = 0; i < m[name].count; i++) {
          if (m[name].instanceMatrix.array[i * 16] === 0) continue;
          const [x, y, z] = posOf(m[name], i);
          const e = edgeOf(seam.shape.w, x - seam.flightX(z) - seam.axis.axisX, y - seam.axis.axisY);
          assert.ok(e.inside, `${form} ${name} ${i}: inside the section`);
          assert.ok(e.dist <= INSET, `${form} ${name} ${i}: ${e.dist.toFixed(2)} units from the edge (stated inset ${INSET})`);
          checked++;
        }
      }
      assert.ok(checked >= 12, `${form}: ${checked} checked`);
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
  assert.deepEqual([text, read('tsl/tunnel-walls.js')].map((t) => (t.match(/outsideOf\(ctx/g) ?? []).length), [1, 1], 'outsideOf is run by the window patch and the glass surface, once each');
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

/** The jets as they stand: how old and how strong each is, the far ones first, left and right. */
const jetsOf = (m) => Array.from({ length: m.count }, (_, i) => ({ age: m.instanceMatrix.array[i * 16 + 2], amp: m.instanceMatrix.array[i * 16 + 4], z: m.instanceMatrix.array[i * 16 + 14] }));

ok('a_snare_sets_off_the_jets_in_pairs_one_behind_the_other_half_a_beat_apart_with_sparks', () => {
  try {
    const r = visit(7);
    const step = (over) => r.rt.update({ ...frame({ z: -100, ...over }), director: { groove: { energy: 0.5 }, sections: 0, bpm: 120 } });
    step({});
    const m = liveMeshes(r);
    assert.equal(m.steam.count, JETS.pairs * 2);
    assert.ok(jetsOf(m.steam).every((j) => j.amp === 0), 'between the hits a wisp at each nozzle');
    assert.equal(live(m.sparks), 0, 'no sparks before a snare');
    step({ events: [{ type: 'snare', amp: 1 }], dt: 0.01 });
    const lit = () => jetsOf(m.steam).filter((j) => j.amp > 0);
    assert.equal(lit().length, 2, 'the nearest pair, left and right');
    const near = lit()[0].z;
    assert.ok(near < -110 && near > -160, `ahead (${near})`);
    assert.equal(live(m.sparks), 8);
    const [, , z] = posOf(m.sparks, 0);
    assert.ok(Math.abs(z - near) < 2, 'the sparks come from there');
    for (let i = 0; i < 24; i++) step({ dt: 0.01 });
    assert.equal(lit().length, 2, 'just before half a beat is gone');
    for (let i = 0; i < 2; i++) step({ dt: 0.01 });
    assert.equal(lit().length, 4, 'the next pair half a beat later');
    assert.ok(Math.min(...lit().map((j) => j.z)) === near - JETS.cells * ROW.unit);
    for (let i = 0; i < 25; i++) step({ dt: 0.01 });
    assert.equal(lit().length, 6, 'and the one behind it');
    // a pause holds the smoke where it hangs and starts none, Still neither
    const was = Array.from(m.steam.instanceMatrix.array);
    for (const cues of [{ pause: true }, { mute: true }]) r.rt.update({ ...frame({ z: -100, dt: 0.1, events: [{ type: 'snare', amp: 1 }] }), cues });
    assert.deepEqual(jetsOf(m.steam).map((j) => j.age), jetsOf({ count: m.steam.count, instanceMatrix: { array: was } }).map((j) => j.age));
    const still = visit(7);
    still.rt.update(frame({ z: -100, level: 0, events: [{ type: 'snare', amp: 1 }] }));
    assert.equal(live(liveMeshes(still).sparks), 0);
    assert.ok(jetsOf(liveMeshes(still).steam).every((j) => j.amp === 0));
    // a fresh build gives the same picture
    const again = visit(7);
    again.rt.update(frame({ z: -100, level: 0, events: [{ type: 'snare', amp: 1 }] }));
    assert.deepEqual(Array.from(liveMeshes(again).steam.instanceMatrix.array), Array.from(liveMeshes(still).steam.instanceMatrix.array));
  } finally { done(); }
});

ok('the_wall_and_all_that_stands_on_it_read_one_row_which_every_visit_starts_dark', () => {
  try {
    const r = visit(7);
    const R = rowOf(r.ctx);
    const ages = () => R.kickAge.value.toArray();
    r.rt.update(frame({ z: -100 }));
    assert.ok(Math.min(...ages()) > 20, 'no hit yet');
    r.rt.update(frame({ z: -100, events: [{ type: 'kick', amp: 1 }] }));
    assert.equal(ages()[0], 0);
    assert.equal(R.kickAt.value.x, placeOf(-100), 'it starts at the camera');
    r.rt.update({ ...frame({ z: -100, events: [{ type: 'kick', amp: 1 }], dt: 0.4 }), cues: { pause: true } });
    assert.ok(ages()[0] > 0 && ages()[1] > 20, 'a pause starts no other');
    r.rt.build(9);
    r.rt.update(frame({ z: -100 }));
    assert.ok(Math.min(...ages()) > 20, 'the next visit');
    for (const name of ['tsl/tunnel.js', 'tsl/tunnel-bodies.js', 'tsl/tunnel-jets.js']) assert.match(read(name), /const row = rowOf\(ctx\);/, name);
  } finally { done(); }
});

ok('with_a_cable_the_lamps_the_row_and_the_streaks_go_with_its_hits_and_not_with_the_beats', () => {
  try {
    const beat = { type: 'beat', beat: 1, bpm: 120 };
    const hit = { type: 'patch', target: 'world', amp: 0.8 };
    const run = (cabled, events) => {
      const r = visit(7);
      let time = 0;
      const step = (e, dt) => {
        const f = { ...frame({ z: -100, dt, events: e }), cabled };
        f.u.time = time += dt;
        r.rt.update(f);
      };
      step([], 0.02);
      const lamp = r.rt.module.probe().lamp;
      step(events, 0.02);
      const meshes = liveMeshes(r);
      const row = rowOf(r.ctx).kickAge.value.x < 1;
      for (let i = 0; i < 6; i++) step([], 0.02);
      return { row, streaks: live(meshes.streaks) > 0, lamps: r.rt.module.probe().lamp - lamp };
    };
    const [rest, restCabled] = [run(false, []), run(true, [])];
    for (const [cabled, own, other] of [[false, beat, hit], [true, hit, beat]]) {
      const now = run(cabled, [own]);
      const not = run(cabled, [other]);
      const quiet = cabled ? restCabled : rest;
      assert.deepEqual([now.row, now.streaks], [true, true], `${own.type}: the row and the streaks`);
      assert.ok(now.lamps > quiet.lamps + 0.1, `${own.type}: the lamps ${now.lamps.toFixed(2)}`);
      assert.deepEqual(not, { ...quiet, row: cabled }, `${other.type}: nothing, but the row of a cable that is silent`);
    }
  } finally { done(); }
});

ok('the_fan_turns_with_the_level_and_the_bass_and_holds_in_still_muted_and_paused', () => {
  try {
    const angleOf = (r) => voiceOf(r.ctx).run.value.y;
    const run = (over, cues = {}, bass = 0.5) => {
      const r = visit(7);
      for (let i = 0; i < 10; i++) {
        const f = frame({ z: -100, dt: 0.1, ...over });
        f.u.bass = bass;
        f.cues = cues;
        r.rt.update(f);
      }
      return angleOf(r);
    };
    const full = run({});
    assert.ok(full > 1, `the fan turns (${full})`);
    assert.ok(run({}, {}, 1) > full, 'quicker with the bass');
    assert.equal(run({ level: 0 }), 0, 'Still holds it');
    assert.equal(run({ level: 0 }, {}, 1), 0, 'and the bass does not move it at Still');
    assert.equal(run({}, { mute: true }), 0, 'muted holds it');
    assert.equal(run({}, { pause: true }), 0, 'paused holds it');
  } finally { done(); }
});

ok('the_lives_steps_allocate_nothing_and_the_fill_is_pure', () => {
  const text = read('worlds/fill/tunnel.js').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(text, /Math\.random|Date\.now|performance\.now|new Date/);
  const bodies = [];
  let from = 0;
  for (let k = 0; k < 2; k++) {
    from = text.indexOf('update(ctx, frame) {', from);
    assert.ok(from >= 0);
    bodies.push(blockOf(text, 'update(ctx, frame) {', from));
    from += 10;
  }
  bodies.push(blockOf(text, 'function place(seam)'), blockOf(text, 'const burst = (seam, c) => {'), blockOf(text, 'function onWall'), blockOf(text, 'function put'), blockOf(text, 'function clockOf'));
  for (const body of bodies) {
    assert.doesNotMatch(body, /\bnew\b|function\b|[=(,]\s*[[{]|return\s*[[{]|\.slice\(|\.map\(|\.filter\(|\.concat\(|\[\.\.\.|\.keys\(|\.entries\(|`|for \(const/, 'a step allocates');
    assert.doesNotMatch(body, /=>/, 'no closure in a step');
  }
  for (const name of ['hash2', 'stir']) assert.deepEqual(allocations(helperBody(read('rng.js'), name)), [], `${name} allocates`);
});

ok('the_five_pieces_have_distinct_geometry_and_the_six_lives_are_named', () => {
  const spec = fillOf('tunnel');
  assert.deepEqual(spec.life.map((f) => f().name), ['end', 'rails', 'vents', 'streaks', 'openings', 'shelves']);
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
      assert.deepEqual(stagedKinds, ['fill-branch', 'fill-catwalk', 'fill-chamber', 'fill-fan', 'fill-gate', 'fork', 'loose-books', 'loose-ink', 'rails', 'shelf-boards', 'shelf-books', 'shelf-end', 'shelf-posts', 'sparks', 'steam', 'streaks', 'tunnel-end', 'window-0', 'window-1']);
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
  const text = read('tsl/tunnel.js');
  assert.match(text, /W\.shareOf = \(index, z\) => \{[^}]*\.mul\(W\.wired\);/, 'a surface\'s share of the wall is multiplied by the flag');
  assert.match(text, /return wallN\.shareOf\(LIQUID, z\)/, 'and the wobble by the share');
  assert.match(read('worlds/tunnel.js'), /nodes\.setWired\(visit\.wired\)/, 'every build sets it from the pick');
});

ok('a_hook_a_life_sets_is_by_assignment_on_the_given_context_only', () => {
  const text = read('worlds/fill/tunnel.js');
  assert.doesNotMatch(text, /ctx\.(land|chain|gpu)\.\w+\s*\(/, 'no method on the live land, chain or gpu');
  assert.doesNotMatch(text, /\.world\.\w+\s*=/, 'the fill sets no world hook');
  const world = read('worlds/tunnel.js');
  assert.match(world, /seam\.axis = null;/, 'the seam hook is put back');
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
  } finally { done(); }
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

ok('the_pieces_stand_from_their_own_space_and_the_instance_s_place_and_pulse_with_the_wall_s_light', () => {
  const { ctx } = makeCtx();
  for (const name of pieceNames('tunnel')) {
    const m = fillOf('tunnel').pieces[name].material(ctx);
    assert.ok(m.positionNode && m.colorNode, name);
    m.dispose();
  }
  // (their stages are functions, which a walk through the graph does not enter: read as written)
  const text = read('tsl/tunnel-bodies.js').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(text, /positionLocal|positionWorld/, 'the segment is laid from positionGeometry, never from the place the instance gave it');
  assert.match(text, /positionGeometry: g/);
  assert.match(text, /referenceAttribute\('instanceMatrix', 'mat4'\)/);
  assert.match(text, /const \{ extras, light \} = lightsOf\(ctx\);/);
  assert.match(text, /lit\.mul\(light\)/, 'Still stops the beat in them');
  assert.match(text, /emit\.mul\(extras/, 'a shed budget dims them');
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

ok('the_windows_and_forks_share_the_wall\'s_light_and_extras_so_still_stops_their_pulse', () => {
  const { ctx } = makeCtx();
  const nodes = createTunnelNodes(ctx, TUBE);
  const w = windowMaterial(ctx);
  const f = forkMaterial(ctx);
  for (const [name, m] of [['window', w], ['fork', f.material]]) {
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
      rt.update(frame({ z: -50, level: 0, events: [{ type: 'beat', beat: 1, bpm: 120 }, { type: 'kick', amp: 1 }] }));
      rt.update(frame({ z: -50, level: 0 }));
      const root = ctx.fill.live.root;
      const lights = lightsOf(ctx).light;
      assert.equal(lights.value, 0, `visit ${visitNo + 1}: the mount's light is 0 at Still`);
      assert.deepEqual(voiceOf(ctx).hits.value.toArray(), [0, 0, 0, 0], `visit ${visitNo + 1}: nothing beats in the pieces and the end`);
      for (const name of ['window-0', 'fork']) {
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
