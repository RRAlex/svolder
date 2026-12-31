/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the underwater world's fill (themes/voidgarden/worlds/fill/underwater.js, tsl/underwater-fill.js, the
// world's wiring in worlds/underwater.js): six surfaces that change along the flight, three set pieces standing on the
// seabed, two kinds of life that read the feed, and the fill made ahead, taken and dropped through the real worlds/index.js
// record and the real kit (the vendored three and TSL, no GPU).
// Run: node voidgarden-fill-underwater.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allocations, stepBodies, helperBody } from './fixtures/alloc-scan.mjs';
import { cases, n } from './tally.mjs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const url = (f) => new URL(WEB + f, import.meta.url).href;
const T = await import(url('vendor/three.webgpu.js'));
const S = await import(url('vendor/three.tsl.js'));
const { createLib } = await import(url('tsl/lib.js'));
const { createSprites } = await import(url('tsl/sprite.js'));
const FILL = await import(url('worlds/fill.js'));
const KIT = await import(url('worlds/fill-kit.js'));
const UF = await import(url('worlds/fill/underwater.js'));
const UT = await import(url('tsl/underwater-fill.js'));
const UW = await import(url('tsl/underwater.js'));
const WORLD = await import(url('worlds/underwater.js'));
const IDX = await import(url('worlds/index.js'));
const { debugOf } = await import(url('debug.js'));
const { CLEAR: LAND_CLEAR, FLOOR_CLEAR } = await import(url('vj/journey.js'));
const { askedWord, MOOD_NAMES } = await import(url('worlds/looks.js'));

const {
  CELL, CLEAR, BAR_Z, fillCell, fillOf, pieceNames, pieceWord, surfaceAt, surfaceNames, surfaceWord,
} = FILL;
const { ARCH, MANTAS, PILLAR, VENT } = UF;
const { ABYSS, ICE, SURFACES, WATERLINE } = UT;

const { ok, okLater } = cases(process.argv[2]);
const src = (f) => readFileSync(new URL(WEB + f, import.meta.url), 'utf8');
const settle = () => new Promise((resolve) => { setImmediate(resolve); });

const spec = fillOf('underwater');
const moduleFill = () => IDX.createModules().underwater.fill;

// ---------------------------------------------------------------- the registry

ok('the_fill_has_six_surfaces_three_pieces_and_two_lives_in_the_order_the_tsl_names_them', () => {
  assert.ok(spec, 'registered');
  assert.deepEqual(surfaceNames('underwater'), ['sand', 'rock', 'coral', 'ice', 'abyss', 'waterline']);
  assert.deepEqual([...SURFACES], surfaceNames('underwater'));
  assert.deepEqual([ICE, ABYSS, WATERLINE], [3, 4, 5]);
  assert.deepEqual(pieceNames('underwater'), ['arch', 'pillar', 'vent']);
  assert.equal(spec.life.length, 2);
  assert.equal(moduleFill(), spec, 'the world module exposes it');
  for (const name of surfaceNames('underwater')) assert.equal(typeof spec.surfaces[name], 'function', name);
  for (const p of Object.values(spec.pieces)) assert.ok(!p.debugOnly && p.anchor === 'floor' && p.extras !== true);
  assert.ok(spec.window.ahead + spec.window.behind <= KIT.SLOTS * CELL, 'the window fits the pools');
  assert.ok(spec.window.ahead >= UW.FADE.to, 'pieces are placed as far as the water shows');
});

ok('the_words_force_a_surface_or_a_piece_and_the_moods_keep_their_own', () => {
  for (const name of SURFACES) {
    assert.deepEqual(surfaceWord(`underwater:${name}`), { world: 'underwater', surface: name });
    const asked = debugOf(`?vg-debug=world:underwater,underwater:${name}`);
    assert.deepEqual(asked.surface, { world: 'underwater', surface: name });
    assert.deepEqual(asked.unknown, [], name);
    assert.equal(askedWord(`?vg-debug=underwater:${name}`, 'underwater:', MOOD_NAMES), null, `${name} is no mood`);
  }
  for (const mood of MOOD_NAMES) {
    assert.equal(surfaceWord(`underwater:${mood}`), null, `${mood} is no surface`);
    assert.equal(debugOf(`?vg-debug=world:underwater,underwater:${mood}`).surface, null);
    assert.deepEqual(debugOf(`?vg-debug=world:underwater,underwater:${mood}`).unknown, [], 'a mood word stays a known word');
  }
  for (const name of ['arch', 'pillar', 'vent']) {
    assert.equal(pieceWord(`piece:${name}`), name);
    assert.equal(debugOf(`?vg-debug=world:underwater,piece:${name}`).piece, name);
  }
  assert.equal(pieceWord('piece:reef'), null);
});

// ---------------------------------------------------------------- the schedule

ok('a_visit_is_never_one_surface_and_every_surface_comes_along_the_flight', () => {
  const seen = new Set();
  for (let seed = 0; seed < 200; seed++) {
    const visit = new Set();
    for (let bar = 0; bar < 24; bar++) {
      const s = surfaceAt(seed, 'underwater', (bar + 0.5) * BAR_Z, 0, { a: 0, b: 0, mix: 0 });
      visit.add(s.a);
      seen.add(s.a);
    }
    assert.ok(visit.size >= 3, `seed ${seed}: ${visit.size} surfaces over 24 bars`);
  }
  assert.equal(seen.size, SURFACES.length);
});

// ---------------------------------------------------------------- the geometry

const reach = (geometry) => {
  const p = geometry.attributes.position;
  let r = 0;
  for (let i = 0; i < p.count; i++) r = Math.max(r, Math.hypot(p.getX(i), p.getZ(i)));
  return r;
};

ok('each_piece_radius_covers_its_geometry_so_the_placer_keeps_it_off_the_flight_line', () => {
  for (const [name, geometry] of [['arch', UF.archGeometry(T)], ['pillar', UF.pillarGeometry(T)], ['vent', UF.ventGeometry(T)]]) {
    const r = reach(geometry);
    const p = spec.pieces[name];
    assert.ok(r <= p.radius, `${name}: reach ${r.toFixed(2)} within radius ${p.radius}`);
    assert.ok(r > p.radius * 0.7, `${name}: the radius is not slack (${r.toFixed(2)} of ${p.radius})`);
  }
  // placed, turned and scaled: no vertex is nearer the flight line than CLEAR
  for (const [name, make] of [['arch', UF.archGeometry], ['pillar', UF.pillarGeometry], ['vent', UF.ventGeometry]]) {
    const geometry = make(T);
    const p = geometry.attributes.position;
    const tmp = { kind: '', z: 0, x: 0, y: 0, rot: 0, scale: 1 };
    let placed = 0;
    for (let cell = -300; cell < 300; cell++) {
      if (!fillCell(tmp, 5, 'underwater', cell, 1, name)) continue;
      placed++;
      const cs = Math.cos(tmp.rot);
      const sn = Math.sin(tmp.rot);
      for (let i = 0; i < p.count; i++) {
        const x = (p.getX(i) * cs + p.getZ(i) * sn) * tmp.scale + tmp.x;
        const z = (-p.getX(i) * sn + p.getZ(i) * cs) * tmp.scale;
        assert.ok(Math.hypot(x, z) >= CLEAR - 0.01 || Math.abs(x) >= CLEAR - 0.01, `${name} cell ${cell}: a vertex at ${x.toFixed(1)}`);
        assert.ok(Math.abs(x) >= CLEAR - 0.01, `${name} cell ${cell}: the flight line is open to ${CLEAR} either side (${x.toFixed(2)})`);
      }
    }
    assert.ok(placed > 50, `${name} is placed`);
  }
});

ok('the_pieces_have_their_feet_in_the_seabed_and_their_normals_face_outward', () => {
  const arch = UF.archGeometry(T);
  const pillar = UF.pillarGeometry(T);
  const vent = UF.ventGeometry(T);
  for (const [name, g, foot, top] of [['arch', arch, ARCH.foot, ARCH.rise], ['pillar', pillar, PILLAR.foot, PILLAR.top], ['vent', vent, VENT.foot, VENT.top]]) {
    g.computeBoundingBox();
    assert.ok(g.boundingBox.min.y <= -foot * 0.95, `${name}: its foot is buried (${g.boundingBox.min.y})`);
    assert.ok(g.boundingBox.max.y >= top * 0.95, `${name}: it rises (${g.boundingBox.max.y})`);
    assert.ok(g.boundingBox.min.y >= -foot * 1.2);
  }
  // the pillar and the vent are round tubes about the y axis: every side normal points away from it
  for (const [g, tip] of [[pillar, PILLAR.top], [vent, VENT.top * 0.85]]) {
    const p = g.attributes.position;
    const nrm = g.attributes.normal;
    let out = 0;
    let sides = 0;
    for (let i = 0; i < p.count; i++) {
      const h = Math.hypot(p.getX(i), p.getZ(i));
      // (the vent's cup is hollow: its inner wall faces the axis)
      if (h < 0.5 || p.getY(i) > tip) continue;
      sides++;
      if (p.getX(i) * nrm.getX(i) + p.getZ(i) * nrm.getZ(i) > 0) out++;
    }
    assert.ok(out / sides > 0.95, `${out} of ${sides} normals face outward`);
  }
  // the arch's crown faces up on its top (so the reef that grows on what faces up grows there) and down on its underside
  const an = arch.attributes.normal;
  const ap = arch.attributes.position;
  let topVertex = 0;
  let lowVertex = -1;
  for (let i = 0; i < ap.count; i++) {
    if (Math.abs(ap.getX(i)) > 1.5) continue;
    if (ap.getY(i) > ap.getY(topVertex) || Math.abs(ap.getX(topVertex)) > 1.5) topVertex = i;
    if (ap.getY(i) > 3 && (lowVertex < 0 || ap.getY(i) < ap.getY(lowVertex))) lowVertex = i;
  }
  assert.ok(an.getY(topVertex) > 0.3, `the crown's top faces up (${an.getY(topVertex).toFixed(2)})`);
  assert.ok(an.getY(lowVertex) < -0.3, `the crown's underside faces down (${an.getY(lowVertex).toFixed(2)})`);
  // the arch's feet stand apart by the legs' span, an opening wider than the flight line's clearance can use
  assert.ok(ARCH.half * 2 > CLEAR);
  const p = arch.attributes.position;
  let under = 0;
  for (let i = 0; i < p.count; i++) if (Math.abs(p.getX(i)) < 3 && p.getY(i) < ARCH.rise - 4 && p.getY(i) > 0) under++;
  assert.equal(under, 0, 'nothing stands in the arch\'s opening');
});

ok('the_glint_is_a_unit_quad_no_fish_geometry_remains_and_the_shadow_is_flat_facing_its_way', () => {
  assert.equal(UF.fishGeometry, undefined, 'no fish geometry');
  assert.equal(UT.schoolMaterial, undefined, 'no school material');
  const glint = UF.shoalGeometry(T);
  glint.computeBoundingBox();
  assert.ok(glint.boundingBox.max.x === 0.5 && glint.boundingBox.min.y === -0.5 && glint.attributes.position.count === 4, 'one unit quad');
  const shadow = UF.shadowGeometry(T);
  shadow.computeBoundingBox();
  assert.equal(shadow.boundingBox.min.y, 0);
  assert.equal(shadow.boundingBox.max.y, 0, 'flat, in the xz plane');
  assert.ok(shadow.boundingBox.min.z < 0 && shadow.boundingBox.max.z > 4, 'the nose toward -z, the tail behind');
  assert.ok(shadow.boundingBox.max.x - shadow.boundingBox.min.x > 8, 'wide wings');
});

ok('pieces_stand_at_one_side_of_the_line_with_no_height_of_their_own', () => {
  const tmp = { kind: '', z: 0, x: 0, y: 0, rot: 0, scale: 1 };
  const side = { arch: 1, vent: 1, pillar: -1 };
  for (const name of Object.keys(side)) {
    let placed = 0;
    for (let cell = -200; cell < 200; cell++) {
      if (!fillCell(tmp, 9, 'underwater', cell, 0.6, name)) continue;
      placed++;
      assert.equal(Math.sign(tmp.x), side[name], `${name}: its side`);
      assert.ok(Math.abs(tmp.y) < 1.6, `${name}: y offset ${tmp.y.toFixed(2)} (its feet are on the seabed)`);
    }
    assert.ok(placed > 20, name);
  }
  assert.ok(Object.values(spec.pieces).every((p) => p.anchor === 'floor'));
});

// ---------------------------------------------------------------- the world and the real runtime

const palette = ['#7fe0ff', '#ff7a4d'];
const lib = createLib(T, S, 'webgl2');
const u = lib.uniformBlock();
const sprites = createSprites(T, S, lib);
const floorY = (x, z) => 3 + Math.sin(x * 0.1) + Math.cos(z * 0.07) * 2;
const frameOf = ({
  z = -100, dt = 0.1, bass = 0.5, kick = 0.3, loud = 0.5, level = 1, wfx = true, sections = 0, x = 0, y = 4,
} = {}) => ({
  t: 3, dt, cam: { x, y, z, lookX: 0, lookY: 3, lookZ: z - 30, roll: 0, fov: 55, aspect: 1.6 },
  wfx, budget: { wfx }, palette, vj: { level }, events: [], cues: {},
  u: { time: 3, bass, loud, light: 1 }, director: { groove: { energy: 0.6, kick }, sections },
});

/** A layers context with the real namespaces (the nodes are made; nothing is compiled) and the counting land and gpu. */
function makeCtx(over = {}) {
  const scene = new T.Scene();
  scene.background = new T.Color(0.01, 0.1, 0.12);
  const log = { compile: [], applied: [], background: [], hidden: [] };
  const set = scene.background.set.bind(scene.background);
  scene.background.set = (...a) => { log.background.push(a); return set(...a); };
  const gate = {};
  const pending = new Promise((resolve) => { gate.open = resolve; });
  const ctx = {
    T, S: over.S ?? S, lib, u, sprites, scene, camera: {}, log, gate,
    terrain: {
      height: floorY, flightX: () => 0, flightY: () => 0, riverX: () => 0,
    },
    land: {
      applyWorld() { log.applied.push('land'); }, warmWorld() { return []; }, releaseWorld() {},
    },
    chain: { applyWorld() { log.applied.push('chain'); }, warmWorld() { return Promise.resolve(); }, releaseWorld() {} },
    gpu: {
      compile: (sc) => {
        log.compile.push(sc.children.map((c) => c.name));
        // a compile skips what is hidden: everything under the stage's scene is visible while it warms
        sc.traverse((o) => { if (o.visible === false) log.hidden.push(o.name || o.type); });
        return pending;
      },
    },
  };
  return ctx;
}
const rtOf = (ctx, modules = {}) => {
  const rt = IDX.createWorldRuntime(ctx, { ...IDX.createModules(), ...modules });
  rt.select('ground');
  rt.build(1);
  return rt;
};
const withWord = (word, fn) => {
  const was = globalThis.location;
  globalThis.location = { search: word ? `?vg-debug=${word}` : '' };
  try { return fn(); } finally { if (was === undefined) delete globalThis.location; else globalThis.location = was; }
};
const live = (ctx) => ctx.fill.live;
const bagOf = () => UW.waterBag(S);

await okLater('the_world_wires_the_pair_s_blend_and_one_hook_serves_a_pair_for_every_build', async () => {
  const ctx = makeCtx();
  const rt = rtOf(ctx);
  rt.select('underwater');
  rt.build(5);
  const first = ctx.world.colour;
  assert.equal(typeof first, 'function');
  assert.notEqual(first, IDX.IDENTITY);
  assert.equal(typeof ctx.world.fillWire.colour, 'function');
  const pair = ctx.fill.initialPair('underwater', 5);
  assert.equal(ctx.world.colour, ctx.world.fillWire.colour(pair.a, pair.b), 'the first hook is its pair\'s');
  assert.equal(ctx.world.fillWire.colour(1, 2), ctx.world.fillWire.colour(1, 2), 'one function for a pair');
  assert.notEqual(ctx.world.fillWire.colour(1, 2), ctx.world.fillWire.colour(2, 1));
  // the same seed again: the same hook (the land is not wired again), the seabed's vertex hook always the same
  const vertex = ctx.world.vertex;
  rt.select('underwater');
  rt.build(5);
  assert.equal(ctx.world.colour, first);
  assert.equal(ctx.world.vertex, vertex);
  // the schedule's pairs and the pair the visit starts on follow the seed
  const starts = new Set();
  for (let seed = 1; seed < 40; seed++) {
    const p = ctx.fill.initialPair('underwater', seed);
    starts.add(`${p.a}:${p.b}`);
  }
  assert.ok(starts.size >= 4, `${starts.size} different first pairs`);
  rt.select('ground');
  assert.equal(ctx.world.fillWire, null);
  assert.equal(ctx.world.colour, IDX.IDENTITY);
});

await okLater('a_forced_surface_is_the_only_pair_and_its_amounts_follow_it', async () => {
  const want = {
    sand: [0, 0, 0], rock: [0, 0, 0], coral: [0, 0, 0], ice: [1, 0, 0], abyss: [0, 1, 0], waterline: [0, 0, 1],
  };
  for (const [name, amounts] of Object.entries(want)) {
    withWord(`world:underwater,underwater:${name}`, () => {
      const ctx = makeCtx();
      const rt = rtOf(ctx);
      rt.select('underwater');
      rt.build(3);
      const forced = SURFACES.indexOf(name);
      assert.equal(ctx.world.colour, ctx.world.fillWire.colour(forced, forced), 'one surface twice is one surface');
      for (let i = 0; i < 4; i++) rt.update(frameOf({ z: -100 - i * 30 }));
      const bag = bagOf();
      assert.deepEqual([bag.amount.ice.value, bag.amount.abyss.value, bag.amount.split.value], amounts, name);
      assert.equal(ctx.world.colour, ctx.world.fillWire.colour(forced, forced), 'no rewire while it is forced');
      // the abyss dims the background the water fades to; any other leaves it
      const dim = ctx.log.background.at(-1);
      if (name === 'abyss') assert.ok(Math.max(...dim) < 0.005, `the background is nearly black (${dim})`);
      else assert.ok(Math.max(...dim) > 0.008, `${name}: the background keeps the water's colour (${dim})`);
    });
  }
});

await okLater('the_amounts_ease_toward_the_run_on_show_a_held_picture_keeps_them_and_a_still_takes_them_at_once', async () => {
  withWord('world:underwater,underwater:ice', () => {
    const ctx = makeCtx();
    const rt = rtOf(ctx);
    rt.select('underwater');
    rt.build(3);
    rt.update(frameOf({ dt: 0 }));
    assert.equal(bagOf().amount.ice.value, 1, 'the first step of a visit takes it');
  });
  // the surface changes under a flying camera: the amount does not jump
  const ctx = makeCtx();
  const rt = rtOf(ctx);
  rt.select('underwater');
  rt.build(3);
  rt.update(frameOf({ dt: 0.1 }));
  const seen = [];
  const kit = ctx.fill;
  const prior = bagOf().amount.abyss.value;
  kit.surface.a = ABYSS;
  kit.surface.b = ABYSS;
  // the kit rewrites its run each frame: stand in for it with the run now showing the abyss
  const real = kit.update;
  kit.update = () => { kit.surface.a = ABYSS; kit.surface.b = ABYSS; kit.surface.mix = 0; };
  for (let i = 0; i < 12; i++) {
    rt.update(frameOf({ dt: 0.1 }));
    seen.push(bagOf().amount.abyss.value);
    if (i !== 2) continue;
    // a stutter or a rewind while it rises: pictures with no time
    for (let k = 0; k < 5; k++) rt.update(frameOf({ dt: 0 }));
    assert.equal(bagOf().amount.abyss.value, seen[2], 'a picture without time leaves it where it is');
  }
  rt.update(frameOf({ dt: 0.1 }));
  assert.ok(bagOf().amount.abyss.value < 1, 'still on its way');
  rt.update({ ...frameOf({ dt: 0 }), whole: true });
  assert.equal(bagOf().amount.abyss.value, 1, 'a whole frame has it at its end');
  kit.update = real;
  assert.ok(prior < 0.01);
  assert.ok(seen[0] > 0 && seen[0] < 0.5, `eased: ${seen[0]}`);
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] >= seen[i - 1]);
  assert.ok(seen.at(-1) > 0.9, `${seen.at(-1)}`);
});

await okLater('a_world_made_ahead_is_prepared_with_its_fill_taken_with_no_build_and_a_drop_frees_only_its_own', async () => {
  // count what each build makes and frees: every geometry and material and mesh, by the build's number
  let builds = 0;
  const frees = {};
  const free = (kind, owner) => { frees[`${kind}${owner}`] = (frees[`${kind}${owner}`] ?? 0) + 1; };
  const wrapped = [];
  for (const [name, p] of Object.entries(spec.pieces)) {
    const g = p.geometry;
    const m = p.material;
    wrapped.push([p, g, m]);
    p.geometry = (TT) => {
      const geometry = g(TT);
      if (name === 'arch') builds++;
      const owner = builds;
      const d = geometry.dispose.bind(geometry);
      geometry.dispose = () => { free(`${name}-g`, owner); d(); };
      return geometry;
    };
    p.material = (ctx) => {
      const material = m(ctx);
      const owner = builds;
      const d = material.dispose.bind(material);
      material.dispose = () => { free(`${name}-m`, owner); d(); };
      return material;
    };
  }
  const lives = spec.life.slice();
  spec.life = lives.map((make) => () => {
    const life = make();
    const owner = builds;
    const d = life.dispose?.bind(life);
    const b = life.build.bind(life);
    life.build = (...a) => { counts.lifeBuilds++; return b(...a); };
    life.dispose = (...a) => { free(`${life.name}-life`, owner); return d?.(...a); };
    return life;
  });
  const counts = { lifeBuilds: 0 };
  try {
    const ctx = makeCtx();
    const rt = rtOf(ctx);
    const record = [];
    const real = ctx.fill.prepare;
    ctx.fill.prepare = (...a) => { const r = real(...a); record.push(r); return r; };
    // (a) the world on show is the ground, its kit on the abyss run; the sea is made ahead with its fill, on the stage, and reads none of that
    ctx.fill.surface.a = ABYSS;
    ctx.fill.surface.b = ABYSS;
    ctx.fill.surface.mix = 0;
    rt.prepare('underwater', 7, frameOf({ z: 0 }));
    assert.equal(record.length, 1, 'the runtime asked the real kit to prepare');
    assert.ok(record[0] && record[0].rec.shown, 'the fill is prepared');
    assert.deepEqual(ctx.log.compile.at(-1).includes('fill'), true, 'the compile sees the fill root');
    assert.deepEqual(ctx.log.hidden, [], 'nothing under the stage is hidden while the compile reads it');
    assert.equal(ctx.scene.children.length, 0, 'nothing of it in the live scene');
    assert.equal(ctx.world.colour, IDX.IDENTITY, 'a hook is set by assignment on the stage, never on the live context');
    assert.equal(ctx.world.fillWire, null);
    assert.equal(bagOf().amount.ice.value + bagOf().amount.abyss.value + bagOf().amount.split.value, 0);
    const madeAhead = [builds, counts.lifeBuilds, Object.keys(frees).length];
    assert.equal(madeAhead[0], 1);
    assert.equal(madeAhead[1], 2, 'both lives built on the stage');
    ctx.gate.open();
    await settle();
    // (b) the take builds nothing: the prepared fill is the live one
    rt.select('underwater');
    rt.build(7);
    assert.equal(builds, 1, 'builds at the take: 0');
    assert.equal(counts.lifeBuilds, 2, 'no life built at the take');
    assert.equal(live(ctx).root, record[0].root, 'adopted');
    assert.equal(ctx.scene.children.filter((c) => c.name === 'fill').length, 1);
    for (let i = 0; i < 6; i++) rt.update(frameOf({ z: -i * 20 }));
    assert.deepEqual(frees, {}, 'nothing freed at the take, nor in the lingering updates');
    assert.equal(live(ctx).meshes.length, 3, 'one instanced draw for each piece kind');
    assert.ok(live(ctx).meshes.reduce((a, m) => a + m.count, 0) > 0, 'pieces stand in the window');
    // (d) out of the sea frees the fill, once, at once
    rt.select('ground');
    assert.equal(ctx.scene.children.length, 0);
    assert.equal(frees['arch-g1'], 1);
    assert.equal(frees['shoal-life1'], 1);
    assert.equal(frees['manta-life1'], 1);
    // (c) a dropped prepare frees only its own: the live sea is built cold, another one prepared and dropped
    for (const k of Object.keys(frees)) delete frees[k];
    const before = builds;
    rt.select('underwater');
    rt.build(8);
    const liveBuild = builds;
    assert.equal(liveBuild, before + 1, 'cold: one build');
    ctx.gate.open();
    // the twin of the world on show is prepared from a stage while the sea is the live world (`prepare` of a world on show does nothing)
    rt.prepare('underwater', 9, frameOf({ z: 0 }));
    assert.equal(builds, liveBuild, 'the world on show is not prepared');
    rt.prepare('tunnel', 9, frameOf({ z: 0 }));
    rt.prepare(null);
    await settle();
    assert.deepEqual(Object.keys(frees).filter((k) => k.endsWith(String(liveBuild))), [], 'the live build kept everything');
    for (let i = 0; i < 4; i++) rt.update(frameOf({ z: -i * 20 }));
    assert.ok(live(ctx).meshes[0].parent === live(ctx).root && live(ctx).root.parent === ctx.scene, 'still in the live scene');
    // a sea made ahead and dropped (another seed) before it was taken frees its own and not the live one's
    rt.select('ground');
    rt.build(2);
    rt.select('tunnel');
    rt.build(2);
    for (const k of Object.keys(frees)) delete frees[k];
    const mine = builds + 1;
    rt.prepare('underwater', 11, frameOf({ z: 0 }));
    assert.equal(builds, mine);
    rt.prepare(null);
    await settle();
    ctx.gate.open();
    await settle();
    assert.equal(frees[`arch-g${mine}`], 1, 'its own geometry is freed (late, after its compile)');
    assert.equal(frees[`shoal-life${mine}`], 1);
    assert.deepEqual(Object.keys(frees).filter((k) => !k.endsWith(String(mine))), [], 'nothing of any other build');
  } finally {
    for (const [p, g, m] of wrapped) { p.geometry = g; p.material = m; }
    spec.life = lives;
  }
});

await okLater('a_world_jump_into_and_out_of_the_sea_leaves_nothing_of_it_behind_and_the_next_visit_is_the_same', async () => {
  const ctx = makeCtx();
  const rt = rtOf(ctx);
  ctx.gate.open();
  const visit = async (seed) => {
    rt.select('underwater');
    rt.build(seed);
    for (let i = 0; i < 5; i++) {
      rt.update(frameOf({ z: -50 - i * 40 }));
      await settle();
    }
    const kit = live(ctx);
    return {
      root: kit.root.children.map((c) => c.name),
      pieces: kit.meshes.map((m) => Array.from(m.instanceMatrix.array.subarray(0, m.count * 16))),
      colour: ctx.world.colour,
      manta: Array.from(kit.root.children.find((c) => c.name === 'manta-shadow').instanceMatrix.array),
    };
  };
  const a = await visit(5);
  const seaWire = ctx.world.fillWire;
  assert.ok(seaWire, 'the sea has a wire');
  for (const to of ['tunnel', 'ground']) {
    rt.select(to);
    rt.build(1);
    assert.ok(ctx.world.fillWire !== seaWire, `${to}: the sea's wiring is gone`);
    // the ground has no wire of its own: the build's reset is what clears the one before it (the tunnel's)
    if (to === 'ground') assert.ok(ctx.world.fillWire === null, 'ground: no wire is left from the world before');
    assert.equal(ctx.scene.children.some((c) => c.name === 'fill' && c.children.some((m) => m.name === 'shoal')), false, `${to}: no glints left in the scene`);
    assert.equal(ctx.world.post === UW.waterBag ? 1 : 0, 0);
  }
  const b = await visit(5);
  assert.deepEqual(b.root, a.root);
  assert.deepEqual(b.pieces, a.pieces, 'the same pieces stand in the same places');
  assert.deepEqual(b.manta, a.manta, 'and the shadows lie where they did');
  assert.equal(b.colour, a.colour, 'and the same pair\'s hook is wired');
  rt.select('ground');
  assert.equal(ctx.scene.children.length, 0);
  assert.equal(bagOf().amount.ice.value >= 0, true);
});

// ---------------------------------------------------------------- the life

const stage = () => {
  const ctx = makeCtx();
  const rt = rtOf(ctx);
  rt.select('underwater');
  rt.build(4);
  return { ctx, rt, kit: live(ctx) };
};
const shoalOf = (kit) => kit.lives.find((l) => l.name === 'shoal');
const hatAt = (amp = 1) => ({ events: [{ type: 'hat', amp }] });

ok('the_shoal_is_a_seeded_cloud_within_a_stated_count_and_clear_of_the_flight_line', () => {
  assert.equal(UT.GLINTS, UT.SHOALS * UT.SHOAL_GLINTS);
  assert.ok(UT.GLINTS <= UT.GLINTS_MAX && UT.GLINTS_MAX === 256, `${UT.GLINTS} glints, never more than 256`);
  const plan = (seed) => {
    const cloud = new Float32Array(UT.GLINTS * 4);
    const place = new Float32Array(UT.GLINTS * 4);
    UF.shoalPlan(seed, cloud, place);
    return { cloud, place };
  };
  const a = plan(7);
  assert.deepEqual(a, plan(7), 'the same seed, the same cloud');
  assert.notDeepEqual(a.cloud, plan(8).cloud, 'another seed, another cloud');
  const sides = new Set();
  for (let k = 0; k < UT.SHOALS; k++) {
    const o = k * UT.SHOAL_GLINTS * 4;
    const lateral = Math.abs(a.place[o]);
    sides.add(Math.sign(a.place[o]));
    assert.ok(lateral >= UF.SHOAL.lateral[0] && lateral <= UF.SHOAL.lateral[1], `shoal ${k} drifts ${lateral.toFixed(1)} units off the line`);
    for (let j = 1; j < UT.SHOAL_GLINTS; j++) assert.equal(a.place[o + j * 4], a.place[o], 'a cloud shares its centre');
  }
  for (let i = 0; i < UT.GLINTS; i++) {
    const [x, y, z, gate] = a.cloud.subarray(i * 4, i * 4 + 4);
    assert.ok(Math.hypot(x, z) <= UF.SHOAL.radius[1] * 1.5 && Math.abs(y) <= UF.SHOAL.radius[1] * 0.45, 'inside its cloud');
    assert.ok(gate >= 0 && gate < 1);
  }
  // a cloud, not a body: the points do not repeat a shape from one cloud to the next
  const first = Array.from(a.cloud.subarray(0, UT.SHOAL_GLINTS * 4));
  assert.notDeepEqual(first, Array.from(a.cloud.subarray(UT.SHOAL_GLINTS * 4, UT.SHOAL_GLINTS * 8)));
  const { kit } = stage();
  const mesh = kit.root.children.find((c) => c.name === 'shoal');
  assert.equal(mesh.count, UT.GLINTS);
  assert.equal(kit.root.children.some((c) => c.name === 'fish'), false, 'no fish mesh');
});

ok('no_glint_can_fill_the_view_near_the_eye', () => {
  // the glint's place in the shader: the cloud's centre (lateral offset and drift, height and drift, any place along the
  // flight) and its own offset turned by the cloud's spin and swelled by the bass (up to 1.4); the nearest it comes to the eye
  // is over every turn, swell and drift, the place along the flight being free
  assert.equal(UT.eyeFade(UT.EYE.from), 0, 'gone at the inner edge');
  assert.equal(UT.eyeFade(UT.EYE.to), 1, 'whole at the outer');
  assert.ok(UT.eyeFade(0.5) === 0 && UT.eyeFade(3) > 0 && UT.eyeFade(3) < 1, 'a ramp between');
  const shader = readFileSync(new URL(WEB + 'tsl/underwater-fill.js', import.meta.url), 'utf8');
  assert.match(shader, /material\.opacityNode = disc\.mul\(smoothstep\(EYE\.from, EYE\.to, dist\)\)/, 'the shader fades by the distance');
  let near = 0;
  let worst = 0;
  let total = 0;
  for (let seed = 0; seed < 50; seed++) {
    const cloud = new Float32Array(UT.GLINTS * 4);
    const place = new Float32Array(UT.GLINTS * 4);
    UF.shoalPlan(seed, cloud, place);
    for (let i = 0; i < UT.GLINTS; i++) {
      total++;
      const [ax, ay, az] = cloud.subarray(i * 4, i * 4 + 4);
      const [lateral, , lift] = place.subarray(i * 4, i * 4 + 4);
      let best = Infinity;
      for (let turn = 0; turn < 64; turn++) {
        const ang = (turn / 64) * Math.PI * 2;
        const rx = ax * Math.cos(ang) - az * Math.sin(ang);
        for (const swell of [1, 1.4]) {
          for (const dx of [-2.5, 0, 2.5]) {
            for (const dy of [-1.2, 0, 1.2]) best = Math.min(best, Math.hypot(lateral + dx + rx * swell, lift + dy + ay * swell));
          }
        }
      }
      if (best < UT.EYE.to) {
        near++;
        const fade = UT.eyeFade(best);
        worst = Math.max(worst, fade);
        // the quad is 0.2 to 0.36 units (0.86 when lit): at the nearest it comes, its opacity is the fade's and under a lit quarter
        assert.ok(fade < 1, `glint ${i} of seed ${seed} comes within ${best.toFixed(2)} and is not faded`);
        if (best <= UT.EYE.from) assert.equal(fade, 0, `glint ${i} of seed ${seed} within ${best.toFixed(2)} is gone`);
      }
    }
  }
  assert.ok(near > 0, `some glints (${near} of ${total}) do come near the eye: the fade is what keeps them out of the view`);
});

ok('the_clouds_turn_with_the_bass_and_flash_on_hat_events_only_and_hold_when_quiet', () => {
  const run = (bass, level, kick = bass, event = null, over = {}) => {
    const { rt, kit } = stage();
    let peak = 0;
    for (let i = 0; i < 40; i++) {
      rt.update({ ...frameOf({ bass, kick, level, dt: 0.1, z: -i, wfx: over.wfx ?? true }), ...(event && i % 5 === 0 ? event : {}), ...over });
      peak = Math.max(peak, shoalOf(kit).flash);
    }
    return { turn: shoalOf(kit).turn, peak };
  };
  const quiet = run(0, 1, 0);
  const loud = run(1, 1);
  const calm = run(1, 0.5);
  const still = run(1, 0, 1, hatAt());
  assert.ok(loud.turn > quiet.turn * 3, `the bass turns the clouds: ${loud.turn} against ${quiet.turn}`);
  assert.ok(calm.turn > 0 && calm.turn < loud.turn, `Calm softens: ${calm.turn}`);
  assert.equal(still.turn, 0, 'Still: the clouds hold');
  assert.equal(still.peak, 0, 'Still: nothing flashes');
  // hats flash; beats, kicks and snares alone do not; a silent frame stream never does
  assert.ok(run(0.5, 1, 0.5, hatAt()).peak > 0.9, 'a hat event flashes');
  assert.equal(run(0.5, 1, 0.5, { events: [{ type: 'beat', beat: 1 }, { type: 'kick', amp: 1 }, { type: 'snare', amp: 1 }] }).peak, 0, 'no hat, no flash');
  assert.equal(run(0, 1, 0).peak, 0, 'silent: a quiet drift and no flash');
  for (const cues of [{ mute: true }, { pause: true }]) {
    const r = run(1, 1, 1, hatAt(), { cues });
    assert.equal(r.turn, 0, `${Object.keys(cues)[0]}: nothing turns`);
    assert.equal(r.peak, 0, `${Object.keys(cues)[0]}: nothing flashes`);
  }
  // the flash is one event's, and falls away between events
  const { rt, kit } = stage();
  rt.update({ ...frameOf({ dt: 0.1 }), ...hatAt() });
  const lit = shoalOf(kit).flash;
  for (let i = 0; i < 10; i++) rt.update(frameOf({ dt: 0.1 }));
  assert.ok(lit > 0.9 && shoalOf(kit).flash < lit * 0.05, `falls away: ${lit} to ${shoalOf(kit).flash}`);
  // the effects off (the weak rung): glints drift, no flash, unless the word forces it
  assert.equal(run(0.5, 1, 0.5, hatAt(), { wfx: false }).peak, 0, 'wfx shed: quiet glints');
  const forced = withWord('shoal:on', () => run(0.5, 1, 0.5, hatAt(), { wfx: false }));
  assert.ok(forced.peak > 0.9, 'shoal:on flashes whatever the rung');
  withWord('shoal:off', () => {
    const s2 = stage();
    assert.equal(s2.kit.root.children.some((c) => c.name === 'shoal'), false, 'shoal:off draws none');
  });
});

ok('the_seabed_caustics_pulse_once_for_each_kick_event_and_fall_in_under_a_second', () => {
  const at = (time, events = [], over = {}) => {
    const f = frameOf({ dt: 0.1, ...over });
    return { ...f, events, u: { ...f.u, time } };
  };
  const { rt } = stage();
  rt.update(at(10));
  assert.equal(bagOf().pulse.value, 0, 'nothing before a kick');
  rt.update(at(10.05, [{ type: 'beat', beat: 1 }, { type: 'snare', amp: 1 }, { type: 'hat', amp: 1 }]));
  assert.equal(bagOf().pulse.value, 0, 'a beat, a snare and a hat are not a kick');
  rt.update(at(10.1, [{ type: 'kick', amp: 1 }]));
  assert.equal(bagOf().pulse.value, 1, 'a kick event sets the pulse');
  rt.update(at(10.5));
  const mid = bagOf().pulse.value;
  assert.ok(mid > 0.3 && mid < 0.7, `half way down at 0.4 s: ${mid}`);
  rt.update(at(10.7));
  rt.update(at(10.9));
  rt.update(at(11.1));
  assert.equal(bagOf().pulse.value, 0, `gone within ${UW.PULSE_S} s`);
  // Still, a mute and a pause: no pulse
  for (const over of [{ level: 0 }, { cues: { mute: true } }, { cues: { pause: true } }]) {
    const s2 = stage();
    s2.rt.update(at(20));
    s2.rt.update({ ...at(20.1, [{ type: 'kick', amp: 1 }]), ...over, ...(over.level === 0 ? { vj: { level: 0 } } : {}) });
    assert.equal(bagOf().pulse.value, 0, JSON.stringify(over));
  }
});

ok('the_manta_shadows_lie_on_the_seabed_glide_with_the_motion_level_and_wrap_unseen', () => {
  const { rt, kit } = stage();
  const mesh = kit.root.children.find((c) => c.name === 'manta-shadow');
  assert.equal(mesh.count, MANTAS);
  const at = (i) => { const m = mesh.instanceMatrix.array; return [m[i * 16 + 12], m[i * 16 + 13], m[i * 16 + 14]]; };
  const floorAt = (x, z) => UW.seabedY(floorY(x, z));
  rt.update(frameOf({ z: -100, dt: 0 }));
  const start = [0, 1, 2].map(at);
  for (const [x, y, z] of start) assert.ok(Math.abs(y - (floorAt(x, z) + 0.18)) < 1e-4, 'on the floor');
  for (let i = 0; i < 100; i++) {
    const z = -100 - i * 6;
    rt.update(frameOf({ z, dt: 0.1 }));
    for (let k = 0; k < MANTAS; k++) {
      const [x, y, sz] = at(k);
      assert.ok(Math.abs(sz - z) <= 280 + 1e-6, `a shadow stays within 280 units of the camera (${sz - z})`);
      assert.ok(Math.abs(y - (floorAt(x, sz) + 0.18)) < 1e-4);
    }
  }
  const moved = [0, 1, 2].map(at);
  assert.notDeepEqual(moved, start, 'they glide at Full');
  // Still: the camera stands, the shadows do not move
  const s = stage();
  const m2 = s.kit.root.children.find((c) => c.name === 'manta-shadow');
  s.rt.update(frameOf({ z: -100, dt: 0, level: 0 }));
  const a = Array.from(m2.instanceMatrix.array);
  for (let i = 0; i < 20; i++) s.rt.update(frameOf({ z: -100, dt: 0.1, level: 0 }));
  assert.deepEqual(Array.from(m2.instanceMatrix.array), a, 'at Still they hold');
  // beyond the water's reach a shadow is faded out entirely, so the wrap never shows
  assert.ok(280 > UW.FADE.to);
});

ok('a_fresh_build_twice_gives_the_same_life_and_the_same_still', () => {
  const run = () => {
    const { rt, kit } = stage();
    for (let i = 0; i < 8; i++) rt.update(frameOf({ z: -100 - i * 10, dt: i === 0 ? 0 : 0.1 }));
    const mesh = (name) => kit.root.children.find((c) => c.name === name);
    return {
      manta: Array.from(mesh('manta-shadow').instanceMatrix.array),
      turn: shoalOf(kit).turn, flash: shoalOf(kit).flash,
      pieces: kit.meshes.map((m) => Array.from(m.instanceMatrix.array.subarray(0, m.count * 16))),
      amounts: [bagOf().amount.ice.value, bagOf().amount.abyss.value, bagOf().amount.split.value],
    };
  };
  assert.deepEqual(run(), run());
});

// ---------------------------------------------------------------- the seam with the land

ok('the_flight_gives_the_seabed_as_a_floor_that_never_lifts_a_journey_camera_over_the_land', () => {
  const m = IDX.createModules().underwater;
  const terrain = {
    height: floorY, ground: null, riverX: () => 0,
  };
  const f = m.flight(terrain);
  assert.equal(typeof f.floorAt, 'function');
  for (let x = -50; x <= 50; x += 7) {
    for (let z = -400; z <= 0; z += 9) {
      const land = terrain.height(x, z, 4);
      assert.equal(f.floorAt(x, z), UW.seabedY(land));
      assert.ok(f.floorAt(x, z) <= Math.max(land, 0), 'never above the land');
      // the journey keeps the camera over land + CLEAR and over the world's floor + FLOOR_CLEAR: the land's wins
      assert.ok(f.floorAt(x, z) + FLOOR_CLEAR <= land + LAND_CLEAR + 1e-9, 'the floor never asks for more than the land\'s clearance');
    }
  }
});

// ---------------------------------------------------------------- the shaders and the cost

ok('the_nodes_are_made_once_for_a_pair_and_nothing_here_runs_per_step', () => {
  const fillSrc = src('worlds/fill/underwater.js');
  const worldSrc = src('worlds/underwater.js');
  const tslSrc = src('tsl/underwater-fill.js');
  for (const text of [fillSrc, worldSrc, tslSrc, src('tsl/underwater.js')]) {
    assert.doesNotMatch(text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, ''), /Math\.random|Date\.now|performance\.now|new Date/);
  }
  const bodies = stepBodies(fillSrc, { min: 2 });
  assert.equal(bodies.length, 2, 'the two lives\' updates');
  for (const body of bodies) assert.deepEqual(allocations(body), [], body.trim().split('\n')[0]);
  const world = stepBodies(worldSrc, { min: 1, skip: ['dispose', 'choose', 'paint'] });
  assert.ok(world.length >= 1);
  for (const body of world) assert.deepEqual(allocations(body), [], 'the world\'s update');
  for (const helper of ['amounts', 'shareOf']) {
    const body = helperBody(worldSrc, helper);
    assert.notEqual(body, null, helper);
    assert.deepEqual(allocations(body), [], helper);
  }
});

ok('the_surfaces_live_in_the_worlds_own_material_and_the_land_shader_has_no_branch_for_them', () => {
  for (const f of ['layers/land.js', 'tsl/land.js', 'layers/land-nodes.js']) {
    let text = '';
    try { text = src(f); } catch { continue; }
    assert.doesNotMatch(text, /underwater-fill|abyss|waterline|iceCover/i, f);
  }
  // the land's colour is one variable before the blend, not rebuilt in each of its branches
  assert.match(src('tsl/underwater-fill.js'), /colour\.rgb\.toVar\(\)/);
  // a surface is built only where a pair names it: a hook of one surface twice builds that one and none of the other five
  // the hook's own Fn, and the branch the water lets it through in, run their bodies at node-build time: here at once, so the calls can be counted
  const Fn = (body) => (...args) => {
    const was = S.getCurrentStack();
    S.setCurrentStack(S.stack());
    try { return body(...args); } finally { S.setCurrentStack(was); }
  };
  const ctx = makeCtx({ S: { ...S, Fn, If: (_when, body) => { body(); } } });
  const calls = [];
  const wrapped = {};
  for (const name of SURFACES) { wrapped[name] = spec.surfaces[name]; spec.surfaces[name] = (...a) => { calls.push(name); return wrapped[name](...a); }; }
  try {
    const rt = rtOf(ctx);
    rt.select('underwater');
    rt.build(5);
    for (const [i, name] of [[1, 'rock'], [4, 'abyss'], [5, 'waterline']]) {
      calls.length = 0;
      ctx.world.fillWire.colour(i, i)(S.vec4(0.3, 0.3, 0.3, 1));
      assert.deepEqual(calls, [name]);
    }
  } finally {
    for (const name of SURFACES) spec.surfaces[name] = wrapped[name];
  }
});

ok('the_files_are_in_the_themes_file_list', () => {
  const rs = readFileSync(new URL('../../../bins/svolderd/src/web/themes.rs', import.meta.url), 'utf8');
  assert.match(rs, /js "worlds\/fill\/underwater\.js"/);
  assert.match(rs, /js "tsl\/underwater-fill\.js"/);
});

console.log(`${n} ok`);
process.exit(0);
