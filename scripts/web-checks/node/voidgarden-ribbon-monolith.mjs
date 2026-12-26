/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the centre kinds `ribbon` and `monolith` (themes/voidgarden/layers/centre/ribbon.js, monolith.js,
// flight-spot.js), built on the real layer stack and the real centre host with real three nodes (no GPU): the spot (23
// units down the flight line at the sphere's height), the ribbon's geometry and the traces laid down it, the record
// every consumer of `ctx.hero` reads, the monolith's wfx split (glass with a frame copy with it, opaque without, and
// the first frame's budget deciding), the row of three (seeded), the bend's y convention, what a kind owns and frees
// (the frame copy by `free()` only, a dropped warm frees its own and never the live kind's), a build ahead taken by
// the swap with no second twin, Motion Still, and nothing made per step. Run: node voidgarden-ribbon-monolith.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const load = (path) => import(`${WEB}${path}`);
const T = await load('vendor/three.webgpu.js');
const S = await load('vendor/three.tsl.js');
const host = await load('layers/centre-host.js');
const { createLayers } = await load('layers.js');
const { createRig } = await load('motion.js');
const { createDirector } = await load('director.js');
const { fixtureView } = await load('scope-fixture.js');
const { HERO_FIELDS, createHeroRecord, centreAt } = await load('layers/centre.js');
const { SPOT_AHEAD, spotAt, spotOf } = await load('layers/centre/flight-spot.js');
const ribbon = await load('layers/centre/ribbon.js');
const mono = await load('layers/centre/monolith.js');

const REAL = { ...host.FACTORIES };
const text = (rel) => readFileSync(new URL(`${WEB}${rel}`, import.meta.url), 'utf8');
let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };

function fakeGpu(tier) {
  const caps = {
    tier, compute: true, neighbours: tier === 'webgpu', timestamps: false, maxParticles: tier === 'webgpu' ? 160000 : 40000,
  };
  return {
    T, S, tier, caps, renderer: { compute() {}, getDrawingBufferSize: (v) => v.set(1280, 800) }, render() {},
  };
}

/** The kinds the host made, in order, for each name (a spy over the real factories). */
const SLAB = { ask: { form: 'pane', body: 'tinted' } };
function spy() {
  const made = { ribbon: [], monolith: [] };
  for (const name of ['ribbon', 'monolith']) {
    host.FACTORIES[name] = (ctx) => {
      if (name === 'monolith') ctx.slabAsk = SLAB.ask;
      const kind = REAL[name](ctx);
      kind.ctx = ctx;
      made[name].push(kind);
      return kind;
    };
  }
  return made;
}
const unspy = () => { host.FACTORIES.ribbon = REAL.ribbon; host.FACTORIES.monolith = REAL.monolith; };

function stack(tier, { seed = 5, centre = null, world = null, light = 1, scope = true } = {}) {
  const gpu = fakeGpu(tier);
  const layers = createLayers(gpu, { seed, centre, world });
  const rig = createRig({ seed });
  const director = createDirector();
  director.state.seed = seed;
  const view = scope ? fixtureView() : undefined;
  const api = {
    gpu, layers, rig, director, t: 0,
    heroLayer: layers.list.find((l) => l.name === 'hero'),
    step(over = {}) {
      const dt = over.dt ?? 1 / 30;
      api.t += dt;
      rig.step(dt, {
        motion: 'full', features: {}, cues: {}, director: director.state, events: [], aspect: 1.6, terrain: layers.ctx.terrain ?? undefined,
      });
      layers.update({
        t: api.t, dt, cam: rig.cam, u: { ...rig.u, light }, budget: over.budget ?? { q: 1 }, palette: null, seed, director: director.state,
        events: over.events ?? [], looping: over.live, scope: view,
      });
    },
  };
  return api;
}

// ----------------------------------------------------------------------------------------------- the spot
/** A kind taken while its twin may still compile, then a live frame (a live ask waits for that compile; the fallback does not). */
const take = (s, name) => { s.heroLayer.centre.swap(name); s.step({ live: true }); };

await ok('the_spot_is_23_units_down_the_flight_line_at_the_height_the_shots_count_on', () => {
  const terrain = { height: (x, z) => 2 + 0.1 * z * 0, flightX: (z) => 0.5 * z * 0.01, tube: false };
  const out = spotOf({ x: 1, y: 9, z: -40 }, terrain, { x: 0, y: 0, z: 0 });
  assert.equal(SPOT_AHEAD, 23);
  assert.equal(out.z, -63);
  assert.equal(out.x, terrain.flightX(-63));
  // motion.js: max(max(ground, 0) + 4.1, cam.y * 0.35 + 4.1) + 0.6
  assert.ok(Math.abs(out.y - (Math.max(2 + 4.1, 9 * 0.35 + 4.1) + 0.6)) < 1e-9, `y ${out.y}`);
  // a camera held by a swing: the anchor is the flight's, not the camera's
  assert.equal(spotOf({ x: 9, y: 9, z: 0, anchorY: 3, anchorZ: -10 }, terrain, { x: 0, y: 0, z: 0 }).z, -33);
  // a tube: on the axis' height, not the floor's
  assert.ok(Math.abs(spotOf({ x: 0, y: 7, z: 0 }, { ...terrain, tube: true }, {}).y - (6 + 0.6)) < 1e-9);
  // `spotAt` is the same spot at any z, and spotOf is it 23 ahead of the anchor
  const at = spotAt(-100, { x: 0, y: 9, z: -40 }, terrain, {});
  assert.equal(at.z, -100);
  assert.equal(at.x, terrain.flightX(-100));
  assert.equal(at.y, spotOf({ x: 1, y: 9, z: -40 }, terrain, {}).y);
  // no terrain: flat ground
  assert.ok(Number.isFinite(spotOf({ x: 0, y: 6, z: -1 }, null, {}).y));
});

// --------------------------------------------------------------------------------------------- the ribbon
await ok('the_ribbon_lays_the_traces_end_to_end_newest_nearest_flat_where_there_is_none', () => {
  const out = new Float32Array(ribbon.COLS * ribbon.TRACES * 3);
  const mk = (v, w) => ({ l: new Float32Array(256).fill(v), r: new Float32Array(256).fill(-v), weight: w });
  ribbon.layoutAmps([mk(0.5, 1), mk(0.25, 0.6)], out);
  const col = (k, c) => (k * ribbon.COLS + c) * 3;
  assert.equal(out[col(0, 10)], 0.5);
  assert.equal(out[col(0, 10) + 1], -0.5);
  assert.equal(out[col(0, 10) + 2], 1);
  assert.equal(out[col(1, 10)], 0.25);
  assert.ok(Math.abs(out[col(1, 10) + 2] - 0.6) < 1e-6);
  for (let k = 2; k < ribbon.TRACES; k++) assert.deepEqual([...out.slice(col(k, 0), col(k, 0) + ribbon.COLS * 3)].filter((x) => x !== 0), [], `trace ${k} is flat`);
  // the first sample of a trace is the farthest column of its stretch
  const ramp = { l: Float32Array.from({ length: 256 }, (_, i) => i / 255), r: new Float32Array(256), weight: 1 };
  ribbon.layoutAmps([ramp], out);
  assert.ok(out[col(0, 0)] > out[col(0, ribbon.COLS - 1)], 'time runs away from the camera: the late samples are near');
  ribbon.layoutAmps(null, out);
  assert.ok(out.every((x) => x === 0));
});

await ok('the_ribbon_geometry_is_built_once_and_each_frame_rewrites_the_amplitudes_in_place', () => {
  const made = spy();
  try {
    const s = stack('webgl2', { centre: 'ribbon' });
    s.step({ dt: 0 });
    const kind = made.ribbon[0];
    const p = kind.probe();
    const attr = p.geometry.getAttribute('aA');
    const total = ribbon.COLS * ribbon.TRACES;
    assert.equal(p.geometry.getAttribute('position').count, total * 2);
    assert.equal(p.geometry.index.count, (total - 1) * 6);
    const array = attr.array;
    const first = Float32Array.from(array);
    assert.ok(first.some((x) => x !== 0), 'the fixture window draws');
    for (let i = 0; i < 20; i++) s.step({ live: true });
    assert.equal(p.geometry.getAttribute('aA'), attr);
    assert.equal(attr.array, array, 'rewritten in place');
    assert.equal(made.ribbon.length, 1);
    // a silent feed is a flat ribbon
    const quiet = stack('webgl2', { centre: 'ribbon', scope: false });
    quiet.step({ dt: 0 });
    const q = made.ribbon[1].probe().geometry.getAttribute('aA').array;
    assert.ok(q.every((x) => x === 0), 'no trace, no wave');
  } finally {
    unspy();
  }
});

// ---------------------------------------------------------------------------------------------- the record
for (const tier of ['webgl2', 'webgpu']) {
  await ok(`both_kinds_publish_every_field_at_the_spot_the_shots_pivot_on_${tier}`, () => {
    for (const kind of ['ribbon', 'monolith']) {
      const s = stack(tier, { centre: kind });
      s.step({ dt: 0 });
      for (let i = 0; i < 30; i++) s.step({ live: true });
      assert.equal(s.heroLayer.centre.active, kind);
      const rec = s.layers.ctx.hero;
      for (const f of HERO_FIELDS) assert.ok(f in rec, `${kind}.${f}`);
      assert.deepEqual(Object.keys(rec).sort(), Object.keys(createHeroRecord()).sort());
      const cam = s.rig.cam;
      if (kind === 'ribbon') {
        assert.ok(Math.abs(rec.at.z - ((cam.anchorZ ?? cam.z) - 23)) < 1e-6, `${kind}: 23 ahead of the anchor`);
        assert.ok(Math.abs(rec.at.x - rec.pos[0]) < 1e-12 && rec.at.y === rec.pos[1] && rec.at.z === rec.pos[2]);
      } else {
        // the slab's record is the form drawn: its centre, and its foot lower down, at the same place across
        assert.ok(rec.at.y > rec.pos[1], 'the centre is above the foot');
        assert.ok(Math.hypot(rec.at.x - rec.pos[0], rec.at.z - rec.pos[2]) < 0.5 * (rec.at.y - rec.pos[1]), 'the foot is under the centre (to a lean)');
        assert.ok(rec.at.z < (cam.anchorZ ?? cam.z) - 20, 'down the flight line');
      }
      assert.ok(rec.at.size > 1 && rec.hs > 1, `${kind}: a size`);
      assert.equal(rec.swarm, 0, 'no swarm round it');
      for (const f of ['t', 'sdt', 'hs', 'px', 'foc']) assert.ok(Number.isFinite(rec[f]), `${kind}.${f}`);
      assert.ok(rec.sdt > 0);
      // the sphere's own hidden drawing stays out of the view
      assert.equal(s.heroLayer.object.children[0].visible, false);
    }
  });
}

await ok('the_ribbon_runs_beside_the_flight_line', () => {
  const made = spy();
  try {
    const s = stack('webgl2', { centre: 'ribbon' });
    s.step({ dt: 0 });
    const rec = { ...s.layers.ctx.hero, at: { ...s.layers.ctx.hero.at } };
    const cam = s.rig.cam;
    const line = (s.layers.ctx.terrain.flightX ?? s.layers.ctx.terrain.riverX)(rec.at.z);
    assert.ok(Math.abs(Math.abs(rec.at.x - line) - 2.3) < 1e-6, 'beside the line, never on it');
    const mesh = made.ribbon[0].probe().mesh;
    assert.ok(mesh.position.z > rec.at.z, 'the ribbon starts nearer the camera than its record point and runs away from it');
    assert.ok(Math.abs(mesh.position.z - (cam.anchorZ ?? cam.z)) < 2, 'it starts beside the camera');
    assert.ok(ribbon.LENGTH >= 120, 'and runs far out');
    assert.ok(mesh.position.y < rec.at.y, 'a little below the spot');
  } finally {
    unspy();
  }
});


await ok('a_slab_stands_off_the_flight_line_on_the_ground_and_its_bars_start_at_the_floor_level', () => {
  const made = spy();
  try {
    const s = stack('webgl2', { centre: 'monolith' });
    s.step({ dt: 0 });
    const p = made.monolith.at(-1).probe();
    const slab = p.slabs[0];
    const ground = Math.max(s.layers.ctx.terrain.height(slab.position.x, slab.position.z), 0);
    assert.ok(Math.abs(slab.position.y - ground + 0.3) < 1e-6, `it stands on the ground: foot ${slab.position.y} ground ${ground}`);
    const line = (s.layers.ctx.terrain.flightX ?? s.layers.ctx.terrain.riverX)(slab.position.z);
    assert.ok(Math.abs(slab.position.x - line) > 3, 'off the flight line');
    assert.ok([...p.levels].every((v) => v >= 0.1 && v <= 1), 'the bars sit at the floor with no feed');
  } finally {
    unspy();
  }
});

await ok('a_slab_stands_on_the_worlds_own_floor_and_the_record_follows_it', () => {
  const made = spy();
  try {
    const gap = (floorAt) => {
      const s = stack('webgl2', { centre: 'monolith' });
      if (floorAt) s.layers.ctx.terrain.floorAt = floorAt;
      s.step({ dt: 0 });
      const slab = made.monolith.at(-1).probe().slabs[0];
      const h = s.layers.ctx.hero.at;
      return { slab, hero: h.y, ground: Math.max(s.layers.ctx.terrain.height(h.x, h.z), 0) };
    };
    const plain = gap(null);
    const sea = gap(() => -4);
    assert.ok(Math.abs(sea.slab.position.y - (-4 - 0.3)) < 1e-6, `the slab stands on floorAt: foot ${sea.slab.position.y}`);
    assert.ok(Math.abs((sea.hero - plain.hero) - (-4 - plain.ground)) < 1e-3, `the record follows the floorAt (${sea.hero} against ${plain.hero})`);
  } finally {
    unspy();
  }
});

await ok('a_tube_object_on_the_seam_hangs_the_slab_on_the_axis', () => {
  const made = spy();
  try {
    const s = stack('webgl2', { centre: 'monolith' });
    s.step({ dt: 0 });
    const kind = made.monolith.at(-1);
    kind.ctx.terrain.tube = { a: 9, b: 7 };
    // the slab eases to its place on the music clock: a minute of it settles it
    for (let i = 1; i <= 400; i++) {
      kind.update(kind.ctx, {
        t: i * 0.25, dt: 0.25, cam: { ...s.rig.cam, y: 12, anchorY: 12 }, u: { time: i * 0.25, light: 1 }, budget: { q: 1 }, director: { sections: 0 }, events: [],
      });
    }
    delete kind.ctx.terrain.tube;
    const p = kind.probe();
    assert.ok(Math.abs(p.slabs[0].position.y - (12 - 1 + 0.6 - p.pub.scale * 0.3)) < 1e-6, `a slab hangs at the axis (y ${p.slabs[0].position.y})`);
  } finally {
    unspy();
  }
});

await ok('the_frame_copy_of_each_render_target_is_kept_and_freed_and_the_node_method_it_hangs_on_exists', () => {
  assert.equal(typeof T.ViewportTextureNode?.prototype?.getTextureForReference ?? S.ViewportTextureNode?.prototype?.getTextureForReference, 'function', 'three has the method the kind wraps');
  const made = spy();
  try {
    const s = stack('webgl2', { centre: 'monolith' });
    s.layers.ctx.atmo.wfx = true;
    s.step({ dt: 0 });
    const p = made.monolith.at(-1).probe();
    const before = p.copies.length;
    const target = {};
    const a = p.seen.getTextureForReference(target);
    assert.ok(p.copies.includes(a) && p.copies.length === before + 1, 'a copy made for a render target is kept');
    assert.equal(p.seen.getTextureForReference(target), a, 'and is the same one the next time');
    assert.equal(p.copies.length, before + 1);
    let freed = 0;
    for (const t of p.copies) t.addEventListener('dispose', () => freed++);
    made.monolith.at(-1).free();
    assert.equal(freed, before + 1, 'free disposes every copy');
  } finally {
    unspy();
  }
});

await ok('a_compile_still_under_way_gets_its_frame_copy_after_the_glass_was_let_go', () => {
  const made = spy();
  try {
    const s = stack('webgl2', { centre: 'monolith' });
    s.layers.ctx.atmo.wfx = true;
    s.step({ dt: 0 });
    const kind = made.monolith.at(-1);
    const { seen: glass } = kind.probe();
    kind.adopt(s.layers.ctx, false);
    assert.equal(kind.probe().wears, 'opaque');
    assert.equal(kind.probe().copies, null);
    const target = {};
    const late = glass.getTextureForReference(target);
    assert.ok(late?.isFramebufferTexture, 'the build that still reads the glass ends');
    assert.equal(glass.getTextureForReference(target), late);
    assert.equal(kind.probe().copies, null, 'and brings back no copy of the glass let go');
  } finally {
    unspy();
  }
});

// ------------------------------------------------------------------------------------ the shots keep it in frame
/** The fraction of `points` (world places) in the frustum of the layers' camera, and whether `at` is in it. */
function seen(camera, points, at) {
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  const v = new T.Vector3();
  const inside = (p) => {
    v.set(p[0], p[1], p[2]).project(camera);
    return v.z > -1 && v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1;
  };
  return { share: points.filter(inside).length / points.length, centre: inside(at) };
}

await ok('an_orbit_or_spiral_shot_keeps_the_kinds_centre_in_frame_and_a_share_of_the_kind', () => {
  for (const kind of ['ribbon', 'monolith']) {
    for (const shot of ['orbit', 'spiral', 'chase', 'track', 'crane', 'dolly']) {
      const made = spy();
      try {
        const gpu = fakeGpu('webgl2');
        const layers = createLayers(gpu, { seed: 7, centre: kind });
        const rig = createRig({ seed: 7, force: { shot } });
        const director = createDirector();
        director.state.seed = 7;
        let framed = 0;
        let counted = 0;
        let share = 0;
        // some dollies pass with the centre out of the frame: their share is taken over 90 s of them, the others' over 30
        const [steps, least] = shot === 'dolly' ? [2700, 0.75] : [900, 0.85];
        for (let i = 0; i < steps; i++) {
          rig.step(1 / 30, {
            motion: 'full', features: { loud: 0.6, bass: 0.5 }, cues: {}, director: director.state, events: [], aspect: 1.6, terrain: layers.ctx.terrain ?? undefined,
          });
          layers.update({
            t: i / 30, dt: i === 0 ? 0 : 1 / 30, cam: rig.cam, u: { ...rig.u, light: 1 }, budget: { q: 1 }, palette: null, seed: 7, director: director.state, events: [], scope: undefined,
          });
          if (i < 60 || i % 6) continue;
          const p = made[kind].at(-1).probe();
          const pts = [];
          if (kind === 'ribbon') {
            for (let k = 0; k <= 10; k++) pts.push([p.mesh.position.x, p.mesh.position.y, p.mesh.position.z - (k / 10) * ribbon.LENGTH]);
          } else {
            for (const dy of [0, 0.5, 1]) pts.push([p.slabs[0].position.x, p.slabs[0].position.y + dy * p.slabs[0].scale.y, p.slabs[0].position.z]);
          }
          const r = seen(layers.ctx.camera, pts, layers.ctx.hero.pos);
          counted++;
          if (r.centre) framed++;
          share += r.share;
        }
        assert.ok(framed / counted > least, `${kind} in a ${shot}: the record's point is in frame ${framed}/${counted}`);
        assert.ok(share / counted > 0.25, `${kind} in a ${shot}: ${(share / counted).toFixed(2)} of the kind is in frame`);
        layers.dispose();
      } finally {
        unspy();
      }
    }
  }
});

// ---------------------------------------------------------------------------------------------- determinism
await ok('a_still_of_a_seed_is_the_same_twice_and_the_seed_moves_it', () => {
  const key = (kind, seed) => {
    const made = spy();
    try {
      const s = stack('webgl2', { seed, centre: kind });
      s.step({ dt: 0 });
      const p = made[kind][0].probe();
      const mesh = kind === 'ribbon' ? p.mesh : p.slabs[0];
      const extra = kind === 'ribbon' ? Array.from(p.geometry.getAttribute('aA').array.slice(0, 40)) : [p.state.plan.forms, p.state.plan.body];
      return JSON.stringify([mesh.position.toArray(), mesh.rotation.y, mesh.scale.toArray(), extra]);
    } finally {
      unspy();
    }
  };
  for (const kind of ['ribbon', 'monolith']) {
    assert.equal(key(kind, 9), key(kind, 9), kind);
    const keys = new Set([3, 4, 5, 6, 7, 8].map((seed) => key(kind, seed)));
    assert.ok(keys.size > 1, `${kind}: the seed moves it`);
  }
});

// ------------------------------------------------------------------------------------------------ the wfx split
/** The nodes of a material's colour graph, by their type names. */
function typesOf(material) {
  const seen = new Set();
  const types = new Set();
  const walk = (node) => {
    if (!node || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (node.isNode) types.add(node.constructor.type ?? node.constructor.name);
    for (const key of Object.keys(node)) {
      const v = node[key];
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object' && (v.isNode || key.endsWith('Node') || key.startsWith('_n'))) walk(v);
    }
  };
  walk(material.colorNode);
  return types;
}

await ok('with_wfx_the_slab_is_glass_with_a_frame_copy_without_it_opaque_and_no_copy_is_made', () => {
  const made = spy();
  try {
    const on = stack('webgl2', { centre: 'monolith' });
    on.layers.ctx.atmo.wfx = true;
    on.step({ dt: 0, budget: { q: 1, wfx: true } });
    const g = made.monolith.at(-1).probe();
    assert.equal(g.wears, 'glass');
    assert.ok(g.variants.glass && !g.variants.opaque);
    assert.ok(g.variants.glass.transparent && g.variants.glass.depthWrite);
    assert.ok(typesOf(g.variants.glass).has('ViewportTextureNode'), 'it reads the frame behind');
    assert.ok(g.copies && g.copies.length >= 1 && g.copies.every((t) => t.isFramebufferTexture));

    const off = stack('webgl2', { centre: 'monolith' });
    off.layers.ctx.atmo.wfx = false;
    off.step({ dt: 0, budget: { q: 1, wfx: false } });
    const o = made.monolith.at(-1).probe();
    assert.equal(o.wears, 'opaque');
    assert.ok(o.variants.opaque && !o.variants.glass);
    assert.ok(o.variants.opaque.depthWrite, 'tinted glass that writes depth');
    assert.ok(!typesOf(o.variants.opaque).has('ViewportTextureNode'), 'no frame copy in the graph');
    assert.equal(o.copies, null, 'no frame copy exists');
    // the atmosphere's wfx still says true (the last visit's value) while the budget has shed it from frame one; the first
    // frame wears the opaque slab and no frame copy is left, and a later budget that allows wfx never brings the glass back
    const flip = stack('webgl2', { centre: 'monolith' });
    flip.layers.ctx.atmo.wfx = true;
    flip.step({ dt: 0, budget: { q: 1, wfx: false } });
    flip.step({ live: true, budget: { q: 1, wfx: false } });
    flip.step({ live: true, budget: { q: 1, wfx: true } });
    const f = made.monolith.at(-1).probe();
    assert.equal(f.wears, 'opaque');
    assert.ok(f.variants.opaque && !f.variants.glass, 'the glass is let go');
    assert.equal(f.copies, null, 'no frame copy is left');
    // a build with no frame yet (a kind made ahead) goes by the atmosphere's wfx, and compiles only that variant
    for (const fx of [false, true]) {
      const w = stack('webgl2', { seed: 5 });
      w.layers.ctx.atmo.wfx = fx;
      w.gpu.compile = () => Promise.resolve();
      w.layers.ctx.gpu = w.gpu;
      w.step({ dt: 0 });
      w.step({ live: true, events: [{ type: 'vj-centre-warm', name: 'monolith' }] });
      const twin = made.monolith.at(-1).probe();
      assert.equal(twin.wears, fx ? 'glass' : 'opaque', `a warm with wfx ${fx}`);
      assert.equal(twin.copies === null, !fx);
    }
    // the ribbon has no wfx variant at all: one material either way
    assert.ok(!typesOf(REAL.ribbon(on.layers.ctx).probe().material ?? { colorNode: null }).has('ViewportTextureNode'));
  } finally {
    unspy();
  }
});

await ok('the_bend_negates_the_views_y_for_the_screens_y_down_and_the_nodes_say_so', () => {
  const out = { x: 0, y: 0 };
  // a face tilted to look up (view y up): the sample moves up the screen, which is toward smaller v
  assert.ok(mono.bendOf(0, 1, 0, out).y < 0, 'looking up samples a smaller v (up the screen)');
  assert.ok(mono.bendOf(0, -1, 0, out).y > 0, 'looking down samples a larger v');
  assert.ok(mono.bendOf(1, 0, 0, out).x > 0);
  assert.ok(mono.bendOf(0, 0, 0.5, out).x > 0 && mono.bendOf(0, 0, -0.5, out).x < 0, 'the bend grows across the slab');
  assert.equal(mono.bendOf(0, 0, 0, out).x, 0);
  const src = text('layers/centre/monolith.js');
  assert.ok(/n\.y\.negate\(\)\.mul\(BEND_NORMAL\)/.test(src), 'the node graph negates the view y like bendOf');
  assert.ok(/n\.x\.mul\(BEND_NORMAL\)\.add\(across\.mul\(BEND_ACROSS\)\)/.test(src), 'and bends across like bendOf');
});

// ---------------------------------------------------------------------------- made ahead, owned, freed (real host)
/** A stack whose gpu compiles through `compile`, with the host's warm asked for `name`. */
function warmStack(compile) {
  const s = stack('webgl2', { seed: 5 });
  s.gpu.compile = (scene, camera) => (scene?.name === 'vg-beacons-parked' ? Promise.resolve() : compile(scene, camera));
  s.layers.ctx.gpu = s.gpu;
  s.step({ dt: 0 });
  return s;
}

await ok('warming_a_kind_on_the_real_host_builds_it_once_on_a_stage_and_the_swap_takes_that_instance', async () => {
  for (const name of ['ribbon', 'monolith']) {
    const made = spy();
    try {
      let compiled = 0;
      const scenes = [];
      const s = warmStack((scene) => { compiled++; scenes.push(scene); return Promise.resolve(); });
      const c = s.heroLayer.centre;
      s.step({ live: true, events: [{ type: 'vj-centre-warm', name }] });
      assert.equal(made[name].length, 1, `${name}: built ahead`);
      assert.notEqual(made[name][0].ctx, s.layers.ctx, 'on a stage');
      assert.equal(compiled, 1, 'compiled where it is not drawn');
      assert.ok(scenes[0].children.length > 0 && scenes[0].children[0] === made[name][0].object);
      assert.ok(!s.heroLayer.object.children.includes(made[name][0].object), 'not in the live layer');
      s.step({ live: true, events: [{ type: 'vj-centre-warm', name }] });
      assert.equal(made[name].length, 1, 'asking again builds nothing');
      await new Promise((r) => { setTimeout(r, 0); });
      s.step({ live: true, events: [{ type: 'vj-centre', name }] });
      assert.equal(made[name].length, 1, 'the swap builds nothing: the twin is the instance');
      assert.ok(s.heroLayer.object.children.includes(made[name][0].object), 'its object is the layer\'s');
      assert.equal(c.warm, null, 'and takes the twin');
      assert.equal(c.active, name);
      s.step({ live: true });
      assert.equal(made[name].length, 1, 'nothing builds after');
      s.layers.dispose();
    } finally {
      unspy();
    }
  }
});

await ok('a_monolith_taken_as_a_twin_wears_the_variant_of_the_atmosphere_on_show_and_frees_the_other', async () => {
  for (const fx of [true, false]) {
    const made = spy();
    try {
      const s = warmStack(() => Promise.resolve());
      s.layers.ctx.atmo.wfx = fx;
      s.step({ live: true, events: [{ type: 'vj-centre-warm', name: 'monolith' }] });
      const twin = made.monolith[0];
      assert.equal(twin.probe().wears, fx ? 'glass' : 'opaque', 'the twin wore the variant of its warm');
      await Promise.resolve();
      s.layers.ctx.atmo.wfx = !fx;
      take(s, 'monolith');
      assert.equal(made.monolith.length, 1, 'the twin is the instance');
      const p = twin.probe();
      assert.equal(p.wears, fx ? 'opaque' : 'glass', `taken under wfx ${!fx}`);
      assert.ok(fx ? (p.variants.opaque && !p.variants.glass) : (p.variants.glass && !p.variants.opaque), 'the other variant is let go');
      assert.equal(p.copies === null, fx, 'the frame copy is freed with the glass, made with it');
      s.layers.dispose();
    } finally {
      unspy();
    }
  }
});

await ok('a_monolith_made_ahead_is_made_again_when_the_budget_gives_the_effects_up_so_its_take_changes_no_material', async () => {
  for (const next of [false, true]) {
    const made = spy();
    try {
      const s = warmStack(() => Promise.resolve());
      s.layers.ctx.atmo.wfx = true;
      const full = { live: true, budget: { q: 1, wfx: true } };
      const shed = { live: true, budget: { q: 1, wfx: false } };
      let sections = 1;
      while (centreAt(5, sections, 'ground') !== 'monolith') sections++;
      if (next) s.director.state.sections = sections - host.landsIn({ ...s.director.state, sections: 0 });
      s.step(full);
      // the VJ's ask of this visit, or the pick of the next world
      if (next) s.heroLayer.centre.prepareWorld('ground', 5, sections);
      else s.step({ ...full, events: [{ type: 'vj-centre-warm', name: 'monolith' }] });
      const twins = () => made.monolith.length;
      assert.equal(made.monolith.at(-1).probe().wears, 'glass');
      const was = twins();
      s.step(full);
      assert.equal(twins(), was, 'the same budget makes nothing');
      s.step(shed);
      assert.equal(twins(), was + 1, 'the twin is made again');
      const twin = made.monolith.at(-1);
      assert.equal(twin.probe().wears, 'opaque');
      const worn = twin.probe().variants.opaque;
      await new Promise((r) => { setTimeout(r, 0); });
      if (!next) {
        s.step({ ...shed, events: [{ type: 'vj-centre', name: 'monolith' }] });
        s.step(shed);
        assert.equal(twins(), was + 1, 'the take builds nothing');
        assert.equal(twin.probe().variants.opaque, worn, 'and wears the material that was compiled');
        assert.equal(twin.probe().variants.glass, null, 'no glass is made on the way');
      }
      s.layers.dispose();
    } finally {
      unspy();
    }
  }
});

await ok('a_monolith_twin_taken_before_its_compile_settled_keeps_its_variant_until_the_compile_ends', async () => {
  // compiled as glass (wfx true at the warm), taken while the compile is pending under a live wfx false; and the opaque
  // twin (wfx false at the warm) taken under wfx true
  for (const fx of [true, false]) {
    const made = spy();
    try {
      let release;
      const gate = new Promise((r) => { release = r; });
      const s = warmStack(() => gate);
      s.layers.ctx.atmo.wfx = fx;
      s.step({ live: true, events: [{ type: 'vj-centre-warm', name: 'monolith' }] });
      const twin = made.monolith[0];
      const p = twin.probe();
      const compiled = fx ? p.variants.glass : p.variants.opaque;
      assert.ok(compiled, 'the twin compiled its variant');
      const copies = p.copies ? [...p.copies] : [];
      let disposed = 0;
      compiled.addEventListener('dispose', () => disposed++);
      let copyDisposed = 0;
      for (const c of copies) c.addEventListener('dispose', () => copyDisposed++);
      s.layers.ctx.atmo.wfx = !fx;
      take(s, 'monolith');
      s.step({ live: true, budget: { q: 1, wfx: !fx } });
      assert.equal(twin.probe().wears, fx ? 'opaque' : 'glass', `worn under wfx ${!fx}`);
      assert.equal(disposed, 0, 'its material waits for the compile');
      assert.equal(copyDisposed, 0, 'its frame copy waits for the compile');
      release();
      await gate;
      await new Promise((r) => setTimeout(r, 0));
      assert.equal(disposed, 1, 'its material is disposed once the compile settled');
      if (fx) assert.ok(copyDisposed >= 1, 'its frame copy is disposed once the compile settled');
      s.layers.dispose();
    } finally {
      unspy();
    }
  }
});

await ok('a_dropped_warm_frees_its_own_frame_copy_and_never_the_live_kinds', async () => {
  const made = spy();
  try {
    // the live monolith, with its frame copy
    const s = stack('webgl2', { seed: 5, centre: null });
    let release;
    const gate = new Promise((r) => { release = r; });
    s.gpu.compile = () => gate;
    s.layers.ctx.gpu = s.gpu;
    s.step({ dt: 0 });
    const c = s.heroLayer.centre;
    s.step({ live: true, events: [{ type: 'vj-centre-warm', name: 'monolith' }] });
    take(s, 'monolith');
    assert.equal(made.monolith.length, 1, 'the twin is the live kind');
    const live = made.monolith[0].probe();
    assert.ok(live.copies?.length >= 1, 'the live glass has its copy');
    const counts = new Map();
    const count = (owner, textures) => textures.forEach((t) => t.addEventListener('dispose', () => counts.set(owner, (counts.get(owner) ?? 0) + 1)));
    count('live', live.copies);
    // left, and taken again with no twin (built fresh), then a second warm dropped before its compile settles
    c.swap('sphere');
    release();
    await gate;
    await new Promise((r) => setTimeout(r, 0));
    let release2;
    const gate2 = new Promise((r) => { release2 = r; });
    s.gpu.compile = () => gate2;
    take(s, 'monolith');
    const live2 = made.monolith.at(-1).probe();
    counts.clear();
    count('live', live2.copies);
    // the next world's pick is a monolith too: its twin is built beside the live one (the world's slot)
    let sections = 1;
    while (centreAt(5, sections, 'ground') !== 'monolith') sections++;
    c.prepareWorld('ground', 5, sections);
    const twin = made.monolith.at(-1);
    assert.notEqual(twin, made.monolith.at(-2));
    const tp = twin.probe();
    assert.ok(tp.copies.length >= 1, 'the twin has its copy');
    count('twin', tp.copies);
    c.prepareWorld(null);
    assert.equal(counts.get('twin') ?? 0, 0, 'its copy waits for its compile');
    release2();
    await gate2;
    await new Promise((r) => setTimeout(r, 0));
    for (let i = 0; i < 4; i++) s.step({ live: true });
    assert.ok((counts.get('twin') ?? 0) >= 1, 'the twin\'s copy is freed once its compile settled');
    assert.equal(counts.get('live') ?? 0, 0, 'the live kind\'s copy is never touched');
    assert.equal(tp.copies, null, 'the twin has none left');
    assert.ok(live2.copies.length >= 1);
    // leaving frees the live one through free(), once
    c.swap('sphere');
    assert.equal(counts.get('live'), live2.copies?.length ?? counts.get('live'), 'left: its copy is freed by free()');
    s.layers.dispose();
  } finally {
    unspy();
  }
});

await ok('dispose_leaves_the_frame_copy_to_free_and_free_runs_once', () => {
  const made = spy();
  try {
    const s = stack('webgl2', { centre: 'monolith' });
    s.step({ dt: 0 });
    const kind = made.monolith.at(-1);
    const p = kind.probe();
    let freed = 0;
    for (const t of p.copies) t.addEventListener('dispose', () => freed++);
    const copies = p.copies.length;
    kind.dispose(s.layers.ctx);
    assert.equal(freed, 0, 'dispose keeps the copy for free()');
    kind.free();
    kind.free();
    assert.equal(freed, copies, 'free disposes each copy once');
    const o = stack('webgl2', { centre: 'monolith' });
    o.layers.ctx.atmo.wfx = false;
    o.step({ dt: 0, budget: { q: 1, wfx: false } });
    assert.doesNotThrow(() => made.monolith.at(-1).free(), 'an opaque slab frees nothing');
  } finally {
    unspy();
  }
});

// --------------------------------------------------------------------------------------- motion and per step
await ok('at_motion_still_the_ribbon_does_not_turn_and_calm_turns_it_slower', () => {
  const turn = (light) => {
    const made = spy();
    try {
      const s = stack('webgl2', { centre: 'ribbon', light });
      s.step({ dt: 0 });
      const a = made.ribbon[0].probe().state.turn;
      const ph = () => made.ribbon[0].probe().state.turn;
      for (let i = 0; i < 90; i++) s.step({ live: true });
      return ph() - a;
    } finally {
      unspy();
    }
  };
  assert.equal(turn(0), 0, 'Still');
  const full = turn(1);
  const calm = turn(0.5);
  assert.ok(full > 0 && Math.abs(calm - full / 2) < 1e-9, `${calm} vs ${full}`);
});

await ok('nothing_is_made_in_a_kinds_step_no_literal_no_new_no_closure', () => {
  for (const [file, from] of [['layers/centre/ribbon.js', 'update(_ctx, frame) {'], ['layers/centre/monolith.js', 'update(_ctx, frame) {']]) {
    const src = text(file);
    const start = src.indexOf(from);
    const body = src.slice(start, src.indexOf('record(out)', start));
    assert.ok(start > 0 && body.length > 200, file);
    assert.ok(!/\bnew \w|=>|\bfunction\b|\.map\(|\.filter\(|\.slice\(|\.concat\(|\{\s*\w+\s*:|\[[^\]\n]*,[^\]\n]*\]/.test(body.replace(/\/\/.*$/gm, '')), `${file}: something is made per step`);
  }
  const src = text('layers/centre/ribbon.js');
  assert.ok(!/frame\(|Math\.random|Date\.now|performance\.now/.test(src + text('layers/centre/monolith.js') + text('layers/centre/flight-spot.js')), 'pure scene content');
});

await ok('the_world_a_kind_is_picked_in_changes_nothing_of_the_kind_and_a_rebuild_resets_it', () => {
  for (const world of ['ground', 'sky', 'grid', 'tunnel']) {
    for (const kind of ['ribbon', 'monolith']) {
      const s = stack('webgl2', { centre: kind, world });
      s.step({ dt: 0 });
      for (let i = 0; i < 10; i++) s.step({ live: true });
      assert.equal(s.heroLayer.centre.active, kind, `${kind} in ${world}`);
      assert.ok(s.layers.ctx.hero.at.y > -50 && Number.isFinite(s.layers.ctx.hero.at.y));
      s.layers.build(8, world);
      s.step({ dt: 0 });
      assert.equal(s.heroLayer.centre.active, kind);
      s.layers.dispose();
    }
  }
  assert.equal(centreAt(5, 0, 'ground') !== undefined, true);
});

// ------------------------------------------------------------------------------- the same frame drawn again
await ok('the_monolith_moves_nothing_when_the_same_frame_is_drawn_again_whatever_its_dt', () => {
  const made = spy();
  try {
    for (const seed of [1, 3, 4, 5, 6]) {
      made.monolith.length = 0;
      const s = stack('webgl2', { seed, centre: 'monolith' });
      for (let i = 0; i < 3; i++) s.step({ dt: 1 / 30 });
      const p = made.monolith.at(-1).probe();
      const frame = () => ({ t: 3, dt: 0.05, cam: s.rig.cam, u: { ...s.rig.u, time: 3, light: 1 }, budget: { q: 1 }, palette: null, seed, director: s.director.state, events: [], scope: undefined });
      const snap = () => JSON.stringify([p.pub, p.slabs[0].position.toArray(), p.slabs[0].rotation.toArray().slice(0, 3)]);
      s.layers.update(frame()); // the step from the stack's clock to t 3 moves it once
      s.layers.update(frame());
      const first = snap();
      for (let i = 0; i < 4; i++) { s.layers.update(frame()); assert.equal(snap(), first, `seed ${seed} draw ${i}: a repeat moved the slab`); }
      s.layers.dispose();
    }
  } finally { unspy(); }
});

console.log(`voidgarden-ribbon-monolith: ${n} passed`);
