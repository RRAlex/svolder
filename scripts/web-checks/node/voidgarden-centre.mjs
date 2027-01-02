/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the theme Void Garden's centre-piece seam (themes/voidgarden/layers/centre.js, centre-host.js, the
// kind `sphere` in hero.js, the cue in vj/conductor.js, the word in debug.js): the pick sim (about half sphere, an
// alternative never twice in a row, landbars never without land, the ribbon never between close walls, the same pick for
// every reader), the debug word, every reader of `ctx.hero` listed and fed by every kind (the minimum record included),
// the host's swap (a still shows the section's pick at once, a live one waits for a downbeat or the VJ's ask, a forced word holds, a kind builds when picked
// and is freed when left), the warm-up (built ahead off the scene, taken without a second build, dropped at once with
// only the GPU frees deferred), the VJ's cue (the warm a bar ahead, the swap on a downbeat under a white flash, none
// at Still or under forced words) and the layer's cost of a stub (nothing). No GPU, no clock. Run: node voidgarden-centre.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { stackOf } from './fixtures/layer-stack.mjs';
import { cases, n } from './tally.mjs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const load = (path) => import(`${WEB}${path}`);
const centre = await load('layers/centre.js');
const host = await load('layers/centre-host.js');
// the kinds that have a module when the harness starts; a case that needs a stub or a fake puts the slot back from here
const REAL = { ...host.FACTORIES };
const { debugOf, withSwitches } = await load('debug.js');
const { createVj } = await load('vj/conductor.js');
const { createMemory } = await load('vj/memory.js');
const { hitEnvelope } = await load('tsl/hits.js');
const { LAND_PLACES, PLACES, hostOfWorld } = await load('proto/places.js');

// the seam's cases run on stubs (a kind with no module); the real kinds are voidgarden-centre-bars.mjs's
Object.assign(host.FACTORIES, { ribbon: null, monolith: null, landbars: null });

const {
  CENTRES, ALTERNATIVES, NO_LAND, NO_BAND, SPHERE_SHARE, HERO_FIELDS, centreAt, pickCentre, centreWord, createCentreCue, createHeroRecord,
} = centre;

// each layer stack a case builds leaves ~15 MB of ArrayBuffers that V8 frees only once the event loop turns: a case that
// builds many stacks yields between them, or the process holds every one of them at once (GBs for 120 stacks)
const tick = () => new Promise((resolve) => setImmediate(resolve));
const { okLater: ok } = cases(process.argv[2]);
const WORLDS = ['ground', 'sky', 'space', 'underwater', 'tunnel', 'mirror', 'grid', 'data', 'library', 'cave', 'stairs', 'waves', 'sea2'];

// ------------------------------------------------------------------------------------------------ the pick
/** A kind taken while its twin may still compile, then a live frame (a live ask waits for that compile; the fallback does not). */
const take = (s, name) => { s.heroLayer.centre.swap(name); s.step({ live: true }); };

await ok('the_kinds_are_the_four_names_with_the_sphere_first', () => {
  assert.deepEqual([...CENTRES], ['sphere', 'ribbon', 'monolith', 'landbars']);
  assert.deepEqual([...ALTERNATIVES], ['ribbon', 'monolith', 'landbars']);
  assert.deepEqual([...NO_LAND], ['sky', 'space', 'underwater', 'tunnel', ...LAND_PLACES]);
  assert.deepEqual([...NO_BAND], ['tunnel', 'library', 'cave']);
  assert.equal(SPHERE_SHARE, 0.5);
});

await ok('a_pick_is_pure_and_every_reader_of_a_seed_section_and_world_sees_the_same_name', () => {
  for (let seed = 1; seed <= 200; seed++) {
    for (const world of ['ground', 'sky']) {
      for (let s = 0; s < 12; s++) {
        const last = s % 3 === 0 ? 'sphere' : ALTERNATIVES[s % 4];
        assert.equal(pickCentre(seed, s, world, last), pickCentre(seed, s, world, last));
      }
    }
  }
  // the chain reads the same whichever section is asked first
  const late = centreAt(77, 40, 'ground');
  const early = Array.from({ length: 41 }, (_, s) => centreAt(77, s, 'ground'));
  assert.equal(early[40], late);
  assert.equal(centreAt(77, 40, 'ground'), late);
  // and is made of `pickCentre` with the pick before as `last`
  for (let s = 1; s <= 40; s++) assert.equal(early[s], pickCentre(77, s, 'ground', early[s - 1]), `section ${s}`);
  assert.equal(early[0], pickCentre(77, 0, 'ground', 'sphere'));
  const seeds = new Set(Array.from({ length: 60 }, (_, seed) => centreAt(seed + 1, 3, 'ground')));
  assert.ok(seeds.size > 1, 'the seed moves the pick');
});

/** The alternatives a world can show: what is barred from a drawn place or from the world it stands in for is not one. */
const listed = (list, world) => list.includes(world) || list.includes(hostOfWorld(world));
const able = (world) => ALTERNATIVES.filter((name) => !(name === 'landbars' && listed(NO_LAND, world)) && !(name === 'ribbon' && listed(NO_BAND, world)));

await ok('the_pick_sim_gives_the_sphere_half_of_the_sections_and_never_the_same_alternative_twice', () => {
  for (const world of WORLDS) {
    let sphere = 0;
    let total = 0;
    const seen = new Set();
    for (let seed = 1; seed <= 400; seed++) {
      let prev = null;
      for (let s = 0; s < 120; s++) {
        const pick = centreAt(seed, s, world);
        assert.ok(CENTRES.includes(pick), `${world}: ${pick}`);
        if (pick === 'sphere') sphere++;
        else {
          seen.add(pick);
          if (able(world).length > 1) assert.notEqual(pick, prev, `${world} seed ${seed} section ${s}: ${pick} twice in a row`);
        }
        prev = pick;
        total++;
      }
    }
    const share = sphere / total;
    assert.ok(share > 0.47 && share < 0.53, `${world}: the sphere's share is ${share.toFixed(3)}`);
    assert.deepEqual([...seen].sort(), able(world).sort(), world);
  }
});

await ok('landbars_is_never_picked_on_sky_space_underwater_or_tunnel', () => {
  for (const world of NO_LAND) {
    for (let seed = 1; seed <= 300; seed++) {
      for (let s = 0; s < 60; s++) assert.notEqual(centreAt(seed, s, world), 'landbars', `${world} ${seed} ${s}`);
    }
  }
  let on = 0;
  for (let seed = 1; seed <= 300; seed++) for (let s = 0; s < 60; s++) if (centreAt(seed, s, 'ground') === 'landbars') on++;
  assert.ok(on > 1000, `landbars is picked on the ground (${on})`);
  // a stray last of a kind the world cannot show does not get it picked either
  for (let s = 0; s < 400; s++) assert.notEqual(pickCentre(s, s, 'sky', 'ribbon'), 'landbars');
});

await ok('the_ribbon_is_never_picked_where_walls_stand_close_round_the_flight', () => {
  for (const world of NO_BAND) {
    for (let seed = 1; seed <= 300; seed++) {
      for (let s = 0; s < 60; s++) assert.notEqual(centreAt(seed, s, world), 'ribbon', `${world} ${seed} ${s}`);
    }
  }
  // the one alternative left in a tunnel may follow itself, so the sphere keeps its half there
  const lone = Array.from({ length: 200 }, (_, s) => pickCentre(s, s, 'tunnel', 'monolith'));
  assert.ok(lone.includes('monolith') && lone.every((name) => name === 'sphere' || name === 'monolith'), `${new Set(lone)}`);
});

await ok('landbars_is_never_picked_in_a_drawn_land_and_a_drawn_scene_keeps_what_its_world_bars', () => {
  assert.equal(LAND_PLACES.length, 8);
  for (const place of LAND_PLACES) {
    let other = 0;
    for (let seed = 1; seed <= 300; seed++) {
      for (let s = 0; s < 60; s++) {
        const pick = centreAt(seed, s, place);
        assert.notEqual(pick, 'landbars', `${place} ${seed} ${s}`);
        if (pick !== centreAt(seed, s, 'ground')) other++;
      }
    }
    assert.ok(other > 1000, `the ground still shows it (${other} picks differ)`);
  }
  for (const [place, world] of Object.entries(PLACES)) {
    if (LAND_PLACES.includes(place)) continue;
    for (let seed = 1; seed <= 20; seed++) for (let s = 0; s < 60; s++) assert.equal(centreAt(seed, s, place), centreAt(seed, s, world), `${place} ${seed} ${s}`);
  }
});

// ------------------------------------------------------------------------------------------ the debug word
await ok('the_debug_word_centre_names_a_kind_and_nothing_else', () => {
  for (const name of CENTRES) {
    assert.equal(centreWord(`centre:${name}`), name);
    const asked = debugOf(`?vg-debug=centre:${name}`);
    assert.equal(asked.centre, name);
    assert.deepEqual(asked.unknown, []);
  }
  assert.equal(centreWord('centre:cube'), null);
  assert.equal(centreWord('centre'), null);
  assert.equal(centreWord(undefined), null);
  assert.equal(debugOf('?vg-debug=centre:cube').centre, null);
  assert.deepEqual(debugOf('?vg-debug=centre:cube').unknown, ['centre:cube']);
  assert.equal(debugOf('?vg-debug=nosky').centre, null);
  const seen = [];
  withSwitches((gpu, options) => seen.push(options), debugOf('?vg-debug=centre:ribbon'))(null, { seed: 1 });
  withSwitches((gpu, options) => seen.push(options), null)(null, { seed: 1 });
  assert.equal(seen[0].centre, 'ribbon');
  assert.equal(seen[1].centre, null);
});

// ---------------------------------------------------------------------- the stack on a fake gpu, both tiers
const T = await load('vendor/three.webgpu.js');
const S = await load('vendor/three.tsl.js');

/** The layers with a rig and a director, `step(over)` a step of them; a case gives its card a `compile` of its own. */
function stack(tier, options) {
  const s = stackOf(tier, { ...options, more: (over) => ({ vj: over.vj }) });
  // the beacons layer compiles its parked crystal body ahead: not a compile of the centre, so the cases do not see it
  let compileOf;
  Object.defineProperty(s.gpu, 'compile', {
    get: () => (compileOf ? (scene, camera) => (scene?.name === 'vg-beacons-parked' ? Promise.resolve() : compileOf(scene, camera)) : undefined),
    set: (f) => { compileOf = f; },
    configurable: true,
  });
  return s;
}

/** The ctx.hero consumers of the theme: the files that read the record and the fields each reads. */
const CONSUMERS = {
  'layers/beacons.js': ['at'],
  'layers/river.js': ['at'],
  'layers/land.js': ['pos'],
  'layers/arc.js': ['at'],
  // (the wheel of drops stands round the piece: where it is and how large)
  'layers/drops.js': ['at'],
  'layers/flash.js': ['at'],
  'layers/post.js': ['at'],
  'layers/particles.js': ['t', 'sdt', 'swarm', 'kick', 'lift', 'pos', 'hs', 'px'],
  'scene-wire.js': ['hs', 'pos'],
  'worlds/grid.js': ['hs', 'pos'],
  // (the waterline's drop holds the piece: where it stands and how large it is)
  'worlds/underwater.js': ['at'],
  'layers/atmo/blacklight.js': ['t', 'at'],
  'layers/liquid.js': ['at'],
  'layers/fold.js': ['pos'],
  // (the foot the pattern's rings lie round: a place on the ground, held through a rest, like the fold's and the land's)
  'tsl/pattern.js': ['at'],
};

function walk(dir, out = []) {
  for (const f of readdirSync(new URL(`${WEB}${dir}`, import.meta.url))) {
    if (f === 'vendor') continue;
    const rel = `${dir}${f}`;
    if (statSync(new URL(`${WEB}${rel}`, import.meta.url)).isDirectory()) walk(`${rel}/`, out);
    else if (f.endsWith('.js')) out.push(rel);
  }
  return out;
}

await ok('every_reader_of_ctx_hero_is_listed_and_the_list_is_the_whole_theme', () => {
  const found = {};
  for (const rel of walk('')) {
    const text = readFileSync(new URL(`${WEB}${rel}`, import.meta.url), 'utf8');
    if (/(?:ctx|lc)\??\.hero\b/.test(text) && !/^(layers\/(hero|centre|centre-host)|layers)\.js$/.test(rel)) found[rel] = true;
  }
  assert.deepEqual(Object.keys(found).sort(), Object.keys(CONSUMERS).sort(), 'a new reader of ctx.hero is listed here, with its fields');
  const fields = new Set(HERO_FIELDS);
  for (const [rel, list] of Object.entries(CONSUMERS)) for (const f of list) assert.ok(fields.has(f), `${rel} reads ${f}`);
});

/** `ctx.hero` read through a recording view: the fields read (and `at`'s and `pos`'s parts). */
function watch(ctx, reads) {
  let raw = null;
  const view = (target, prefix) => new Proxy(target, {
    get(t, key) {
      if (typeof key === 'string') reads.add(`${prefix}${key}`);
      const v = t[key];
      return v && typeof v === 'object' ? view(v, `${prefix}${key}.`) : v;
    },
  });
  Object.defineProperty(ctx, 'hero', {
    configurable: true,
    get: () => (raw ? view(raw, '') : raw),
    set: (v) => { raw = v; },
  });
}

for (const tier of ['webgl2', 'webgpu']) {
  await ok(`every_field_the_theme_reads_of_ctx_hero_is_fed_by_every_kind_on_${tier}`, () => {
    for (const kind of CENTRES) {
      const s = stack(tier, { centre: kind });
      const reads = new Set();
      watch(s.layers.ctx, reads);
      s.step({ dt: 0 });
      for (let i = 0; i < 40; i++) s.step({ live: true });
      const top = new Set([...reads].map((r) => r.split('.')[0]));
      for (const f of ['at', 'pos', 'hs', 't', 'sdt', 'swarm', 'kick', 'lift', 'px']) assert.ok(top.has(f), `${kind}: ${f} is read`);
      for (const f of top) assert.ok(HERO_FIELDS.includes(f), `${kind}: ${f} is not a field of the record`);
      const rec = s.layers.ctx.hero;
      for (const f of HERO_FIELDS) assert.ok(f in rec, `${kind}: ${f} is fed`);
      for (const f of ['t', 'sdt', 'hs', 'form', 'swarm', 'kick', 'lift', 'px', 'foc']) assert.ok(Number.isFinite(rec[f]), `${kind}.${f}`);
      for (const f of ['x', 'y', 'z', 'size']) assert.ok(Number.isFinite(rec.at[f]), `${kind}.at.${f}`);
      // every kind feeds live numbers, not the record's defaults
      assert.ok(Math.abs(rec.t - s.t) < 1e-9, `${kind}: t is the frame's`);
      assert.ok(rec.sdt > 0 && rec.hs > 0 && rec.foc >= 1 && rec.at.size > 0 && rec.pos[1] > 0, `${kind}: live numbers ${JSON.stringify(rec)}`);
      assert.equal(rec.pos.length, 3);
      assert.ok(rec.pos.every(Number.isFinite));
      assert.equal(rec.at.x, rec.pos[0]);
      assert.equal(rec.at.y, rec.pos[1]);
      assert.equal(rec.at.z, rec.pos[2]);
    }
  });
}

await ok('a_kind_that_writes_only_at_pos_and_size_keeps_every_consumer_fed_with_finite_numbers', () => {
  const real = host.FACTORIES.ribbon;
  const minimal = () => {
    const object = new T.Group();
    return {
      name: 'ribbon', group: 'base', object,
      build() {},
      update() {},
      dispose() {},
      record(out) {
        out.t = 1; out.sdt = 0.03; out.at.x = 3; out.at.y = 4; out.at.z = 5; out.at.size = 2; out.pos[0] = 3; out.pos[1] = 4; out.pos[2] = 5; out.hs = 2;
      },
    };
  };
  host.FACTORIES.ribbon = minimal;
  try {
    const s = stack('webgl2', { centre: 'ribbon' });
    const reads = new Set();
    watch(s.layers.ctx, reads);
    s.step({ dt: 0 });
    for (let i = 0; i < 20; i++) s.step({ live: true });
    assert.equal(s.heroLayer.centre.active, 'ribbon');
    const rec = s.layers.ctx.hero;
    assert.deepEqual(rec.pos, [3, 4, 5]);
    // the swarm reads weight `swarm` (0 for a kind with none), so it draws none round it
    assert.equal(rec.swarm, 0);
    for (const f of ['t', 'sdt', 'hs', 'form', 'swarm', 'kick', 'lift', 'px', 'foc']) assert.ok(Number.isFinite(rec[f]), f);
    assert.equal(s.layers.list.find((l) => l.name === 'particles').state().weight ?? 0, 0);
  } finally {
    host.FACTORIES.ribbon = real;
  }
});

await ok('the_record_is_one_object_written_in_place_and_the_world_clears_it', () => {
  const s = stack('webgl2', { centre: 'sphere' });
  s.step({ dt: 0 });
  const a = s.layers.ctx.hero;
  s.step({ live: true });
  assert.equal(s.layers.ctx.hero, a, 'no record per frame');
  assert.equal(a.at, s.layers.ctx.hero.at);
  s.layers.build(6, 'sky');
  assert.equal(s.layers.ctx.hero, null, 'a new world starts with no hero placed');
  const empty = createHeroRecord();
  assert.deepEqual(Object.keys(empty).sort(), [...HERO_FIELDS].sort());
});

// ---------------------------------------------------------------------------------------------- the host
/** A fake kind `name` that counts its builds and disposes; its mesh's material counts its `dispose`. */
function fake(name, log) {
  return (ctx) => {
    const object = new T.Group();
    const mesh = new T.Mesh(new T.BoxGeometry(1, 1, 1), new T.MeshBasicMaterial());
    const counts = { built: 0, updated: 0, disposed: 0, geometry: 0, material: 0, texture: 0, freed: 0 };
    mesh.material.map = new T.Texture();
    mesh.geometry.addEventListener('dispose', () => counts.geometry++);
    mesh.material.addEventListener('dispose', () => counts.material++);
    mesh.material.map.addEventListener('dispose', () => counts.texture++);
    object.add(mesh);
    log.push({ name, counts, object });
    return {
      name, group: 'base', object,
      build(c) { counts.built++; counts.ctx = c; log.at(-1).ctx = c; },
      update() { counts.updated++; },
      dispose() { counts.disposed++; mesh.geometry.dispose(); mesh.material.dispose(); mesh.material.map.dispose(); },
      free() { counts.freed++; },
      record(out) { out.t = 0; out.hs = 1; },
    };
  };
}

/** A section number and a world whose pick for `seed` is the alternative `kind`, and the pick before it. */
function sectionOf(seed, kind, world = 'ground') {
  for (let s = 1; s < 200; s++) if (centreAt(seed, s, world) === kind) return s;
  throw new Error(`no section picks ${kind}`);
}

await ok('a_still_shows_the_sections_pick_at_once_and_a_stub_says_so_once_and_draws_the_sphere', () => {
  const logged = [];
  const log = console.info;
  console.info = (text) => logged.push(text);
  host.FACTORIES.ribbon = null;
  try {
    const seed = 5;
    const sections = sectionOf(seed, 'ribbon');
    const s = stack('webgl2', { seed });
    s.director.state.sections = sections;
    s.step({ dt: 0 });
    assert.equal(s.heroLayer.centre.want, 'ribbon');
    assert.equal(s.heroLayer.centre.shown, 'ribbon', 'at once');
    assert.equal(s.heroLayer.centre.active, 'sphere', 'a stub draws the sphere');
    assert.equal(s.heroLayer.object.children[0].visible, true);
    assert.equal(logged.filter((t) => t.includes('ribbon')).length, 1, `logged ${logged}`);
    s.step({ dt: 0 });
    s.step({ dt: 0 });
    assert.equal(logged.filter((t) => t.includes('ribbon')).length, 1, 'once');
    // the same frame twice is the same record
    const a = JSON.stringify(s.layers.ctx.hero);
    s.step({ dt: 0 });
    assert.deepEqual(Object.keys(JSON.parse(a)), HERO_FIELDS.slice().sort((x, y) => Object.keys(s.layers.ctx.hero).indexOf(x) - Object.keys(s.layers.ctx.hero).indexOf(y)));
  } finally {
    console.info = log;
    host.FACTORIES.ribbon = REAL.ribbon;
  }
});

await ok('a_forced_word_holds_one_kind_whatever_the_section_and_the_vj_ask', () => {
  const log = [];
  host.FACTORIES.monolith = fake('monolith', log);
  host.FACTORIES.ribbon = fake('ribbon', log);
  try {
    const s = stack('webgl2', { seed: 5, centre: 'monolith' });
    for (let sections = 0; sections < 6; sections++) {
      s.director.state.sections = sections;
      s.step({ dt: 0 });
      assert.equal(s.heroLayer.centre.shown, 'monolith');
    }
    s.step({ live: true, events: [{ type: 'vj-centre', name: 'ribbon' }, { type: 'vj-centre-warm', name: 'ribbon' }] });
    assert.equal(s.heroLayer.centre.shown, 'monolith');
    assert.equal(s.heroLayer.centre.warm, null);
    assert.equal(s.heroLayer.centre.swap('ribbon'), false);
    assert.equal(log.filter((l) => l.name === 'ribbon').length, 0, 'ribbon was never made');
    const sphere = stack('webgl2', { seed: 5, centre: 'sphere' });
    for (let sections = 0; sections < 6; sections++) {
      sphere.director.state.sections = sections;
      sphere.step({ dt: 0 });
      assert.equal(sphere.heroLayer.centre.shown, 'sphere');
    }
  } finally {
    host.FACTORIES.monolith = REAL.monolith;
    host.FACTORIES.ribbon = REAL.ribbon;
  }
});

await ok('a_live_pick_waits_for_a_downbeat_or_the_vjs_ask_and_a_kind_is_built_when_picked_and_freed_when_left', () => {
  const log = [];
  host.FACTORIES.ribbon = fake('ribbon', log);
  try {
    const seed = 5;
    const sections = sectionOf(seed, 'ribbon');
    const s = stack('webgl2', { seed });
    s.director.state.sections = sections - 1;
    s.director.state.beat = 5.5;
    s.step({ dt: 0 });
    const was = s.heroLayer.centre.shown;
    assert.notEqual(was, 'ribbon');
    assert.equal(log.length, 0, 'nothing is made before it is picked');
    // the section changes mid-bar: the pick is pending
    s.director.state.sections = sections;
    for (let i = 0; i < 5; i++) { s.director.state.beat += 0.2; s.step({ live: true }); }
    assert.equal(s.heroLayer.centre.want, 'ribbon');
    assert.equal(s.heroLayer.centre.shown, was, 'not swapped mid-bar');
    // with no VJ answering the host takes it on the second bar change (the VJ's ask comes on the first)
    s.director.state.beat = 8.01;
    s.step({ live: true });
    assert.equal(s.heroLayer.centre.shown, was, 'the first downbeat is the VJ\'s');
    s.director.state.beat = 12.01;
    s.step({ live: true });
    assert.equal(s.heroLayer.centre.shown, 'ribbon');
    assert.equal(s.heroLayer.centre.active, 'ribbon');
    assert.equal(log.length, 1);
    assert.equal(log[0].counts.built, 1);
    s.step({ live: true });
    assert.ok(log[0].counts.updated >= 1);
    assert.equal(s.heroLayer.object.children[0].visible, false, 'the sphere is hidden while a kind is shown');
    assert.ok(s.heroLayer.object.children.includes(log[0].object));
    // the VJ's ask takes the sphere back at once, mid-bar
    s.heroLayer.centre.swap('sphere');
    assert.equal(s.heroLayer.centre.active, 'sphere');
    assert.equal(log[0].counts.disposed, 1, 'freed on leaving');
    assert.ok(!s.heroLayer.object.children.includes(log[0].object));
    assert.equal(s.heroLayer.object.children[0].visible, true);
    // an event does the same from the frame
    s.step({ live: true, events: [{ type: 'vj-centre', name: 'ribbon' }] });
    assert.equal(s.heroLayer.centre.shown, 'ribbon');
    assert.equal(log.length, 2, 'built again when picked again');
    assert.equal(s.heroLayer.centre.swap('cube'), false, 'an unknown name is refused');
    // a rebuild (a new world) frees the kind and starts at the sphere
    s.layers.build(5, 'ground');
    assert.equal(log[1].counts.disposed, 1);
    assert.equal(s.heroLayer.centre.active, 'sphere');
    s.layers.dispose();
  } finally {
    host.FACTORIES.ribbon = REAL.ribbon;
  }
});

await ok('a_live_ask_is_shown_once_its_twin_has_compiled_and_after_sixteen_bars_of_a_compile_that_never_ends', async () => {
  const log = [];
  host.FACTORIES.ribbon = fake('ribbon', log);
  try {
    const seed = 5;
    const sections = sectionOf(seed, 'ribbon');
    for (const settles of [true, false]) {
      log.length = 0;
      const s = stack('webgl2', { seed, centre: null });
      let release;
      const gate = new Promise((r) => { release = r; });
      s.gpu.compile = (scene) => (scene?.name === 'vg-beacons-parked' ? Promise.resolve() : gate);
      s.layers.ctx.gpu = s.gpu;
      const { centre: c } = s.heroLayer;
      s.director.state.sections = sections - 1;
      s.director.state.beat = 1;
      s.step({ dt: 0 });
      const was = c.shown;
      s.director.state.sections = sections;
      // no warm came before it (the ask of a page's first second): the twin is made now, off the scene
      s.step({ live: true, events: [{ type: 'vj-centre', name: 'ribbon' }] });
      assert.equal(log.length, 1);
      assert.notEqual(log[0].ctx, s.layers.ctx, 'made on a stage');
      // the last three are a bullet's, whose held time is no still
      for (let i = 0; i < 6; i++) s.step({ live: true, dt: i < 3 ? undefined : 0 });
      assert.equal(c.shown, was, 'the kind on show stays while the twin compiles');
      if (settles) {
        release();
        await new Promise((r) => { setTimeout(r, 0); });
        s.step({ live: true });
      } else {
        // a compile that never ends does not hold the section's pick for good
        for (let bar = 1; bar < 16; bar++) {
          s.director.state.beat = bar * 4 + 0.1;
          s.step({ live: true });
          assert.equal(c.shown, was, `still compiling at bar ${bar}`);
        }
        s.director.state.beat = 64.1;
        s.step({ live: true });
      }
      assert.equal(c.shown, 'ribbon');
      assert.equal(log.length, 1, 'the twin is the instance');
      s.layers.dispose();
    }
  } finally {
    host.FACTORIES.ribbon = REAL.ribbon;
  }
});

await ok('the_next_kind_is_built_ahead_on_a_stage_taken_as_the_instance_and_a_dropped_one_is_freed_once', async () => {
  const log = [];
  host.FACTORIES.ribbon = fake('ribbon', log);
  host.FACTORIES.monolith = fake('monolith', log);
  host.FACTORIES.landbars = null;
  try {
    const s = stack('webgl2', { seed: 5, centre: null });
    let release;
    let compiled = 0;
    const gate = new Promise((r) => { release = r; });
    s.gpu.compile = (scene) => { if (scene?.name === 'vg-beacons-parked') return Promise.resolve(); compiled++; assert.ok(scene.children.length > 0); return gate; };
    s.layers.ctx.gpu = s.gpu;
    const { centre: c, object } = s.heroLayer;
    s.step({ dt: 0 });
    s.step({ live: true, events: [{ type: 'vj-centre-warm', name: 'ribbon' }] });
    assert.equal(log.length, 1, 'built ahead');
    assert.equal(log[0].counts.built, 1);
    assert.equal(compiled, 1, 'compiled where it is not drawn');
    assert.ok(!object.children.includes(log[0].object), 'not in the layer yet');
    assert.ok(log[0].ctx !== s.layers.ctx, 'built on a stage, not the live context');
    assert.deepEqual(c.warm, { name: 'ribbon', ready: false });
    s.step({ live: true, events: [{ type: 'vj-centre-warm', name: 'ribbon' }] });
    assert.equal(log.length, 1, 'asking again builds nothing');
    // taken: the twin is the instance (nothing is built, its object goes to the layer), its stage reads the live context
    const stageScene = log[0].ctx.scene;
    assert.ok(stageScene !== s.layers.ctx.scene && stageScene.children.includes(log[0].object));
    take(s, 'ribbon');
    assert.equal(log.length, 1, 'no second build');
    assert.ok(object.children.includes(log[0].object), 'the twin\'s object is the one shown');
    assert.ok(!stageScene.children.includes(log[0].object), 'and has left the stage scene');
    assert.ok(log[0].ctx.scene === s.layers.ctx.scene && log[0].ctx.terrain === s.layers.ctx.terrain, 'its stage hands every property back to the live context');
    assert.equal(c.warm, null);
    assert.equal(c.active, 'ribbon');
    assert.equal(log[0].counts.disposed, 0, 'the twin is not disposed');
    assert.ok(log[0].counts.updated >= 1, 'it is updated as the live kind');
    assert.deepEqual([log[0].counts.material, log[0].counts.geometry, log[0].counts.texture, log[0].counts.freed], [0, 0, 0, 0]);
    // left before the compile settled: the kind goes at once, its resources once that compile has settled
    c.swap('sphere');
    assert.equal(log[0].counts.disposed, 1);
    assert.equal(log[0].counts.freed, 0, 'an unready twin is not freed under its compile');
    assert.deepEqual([log[0].counts.material, log[0].counts.geometry, log[0].counts.texture], [0, 0, 0], 'nor are its materials');
    for (let i = 0; i < 6; i++) s.step({ live: true });
    assert.equal(log[0].counts.freed, 0, 'not while the compile runs');
    release();
    await gate;
    await new Promise((r) => setTimeout(r, 0));
    for (let i = 0; i < 6; i++) s.step({ live: true });
    assert.deepEqual([log[0].counts.material, log[0].counts.geometry, log[0].counts.texture, log[0].counts.freed], [1, 1, 1, 1], 'freed once');
    // a kind with no twin is built fresh on the live context
    take(s, 'monolith');
    assert.equal(log.length, 2);
    assert.ok(log[1].ctx === s.layers.ctx, 'a cold take builds on the live context');
    c.swap('sphere');
    assert.deepEqual(log[1].counts.freed, 1);
    // a warm dropped: module at once, the GPU frees wait for its own compile
    let release2;
    const gate2 = new Promise((r) => { release2 = r; });
    s.gpu.compile = () => gate2;
    c.prepare('monolith');
    assert.equal(log.length, 3);
    c.prepare(null);
    assert.equal(log[2].counts.disposed, 1, 'module disposed at once');
    assert.deepEqual([log[2].counts.material, log[2].counts.texture, log[2].counts.freed], [0, 0, 0]);
    assert.equal(c.warm, null);
    release2();
    await gate2;
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual([log[2].counts.material, log[2].counts.texture, log[2].counts.freed, log[2].counts.disposed], [1, 1, 1, 1], 'freed once after the settle');
    // a warm for the kind on show, a kind with no module, or the sphere builds nothing
    c.prepare('sphere');
    c.prepare('landbars');
    assert.equal(c.warm, null);
    assert.equal(log.length, 3);
    // a rebuild for another seed lets go of a warm
    c.prepare('monolith');
    assert.equal(log.length, 4);
    s.layers.build(6, 'ground');
    assert.equal(log[3].counts.disposed, 1);
    s.layers.dispose();
  } finally {
    host.FACTORIES.monolith = REAL.monolith;
    host.FACTORIES.ribbon = REAL.ribbon;
  }
});

await ok('a_warm_on_a_stage_leaves_the_live_context_untouched_and_the_taken_twin_sets_its_hooks_live', () => {
  const hooked = [];
  const make = (ctx) => {
    const object = new T.Group();
    return {
      name: 'landbars', group: 'base', object,
      build(c) {
        if (c.land) c.land.bars = 'hook';
        c.world.hooked = true;
        c.scene.add(new T.Group());
        hooked.push(c === ctx);
      },
      adopt(c) {
        c.land.bars = 'hook';
        c.world.hooked = true;
      },
      update() {},
      dispose() {},
      record() {},
    };
  };
  host.FACTORIES.landbars = make;
  try {
    const s = stack('webgl2', { seed: 5, centre: null });
    const ctx = s.layers.ctx;
    assert.ok(ctx.land, 'the land layer made its handle');
    s.step({ dt: 0 });
    const before = ctx.scene.children.length;
    s.heroLayer.centre.prepare('landbars');
    assert.equal(s.heroLayer.centre.warm.name, 'landbars');
    assert.equal(ctx.land.bars, null, 'the live land is not hooked');
    assert.equal(ctx.world.hooked, undefined, 'nor the live world hooks');
    assert.equal(ctx.scene.children.length, before, 'nor the live scene');
    s.heroLayer.centre.swap('landbars');
    assert.equal(hooked.length, 1, 'the twin was taken, nothing built live');
    assert.equal(ctx.land.bars, 'hook', 'the taken twin sets its hooks on the live land');
    assert.equal(ctx.world.hooked, true);
  } finally {
    host.FACTORIES.landbars = null;
  }
});

await ok('retiring_a_twin_disposes_it_on_its_stage_and_leaves_the_hook_of_the_live_kind_set', () => {
  const make = () => ({
    name: 'landbars', group: 'base', object: new T.Group(),
    build(c) { c.land.bars = 'hook'; },
    update() {},
    dispose(c) { c.land.bars = undefined; },
    record() {},
  });
  host.FACTORIES.landbars = make;
  try {
    const seed = 5;
    const sections = sectionOf(seed, 'landbars');
    const s = stack('webgl2', { seed, centre: null });
    const ctx = s.layers.ctx;
    s.step({ dt: 0 });
    const c = s.heroLayer.centre;
    c.swap('landbars');
    assert.equal(ctx.land.bars, 'hook', 'the live kind hooks the land');
    s.layers.prepare('ground', seed);
    c.prepareWorld('ground', seed, sections);
    assert.equal(c.warm && c.warm.name, 'landbars', 'built ahead on its stage');
    assert.equal(ctx.land.bars, 'hook');
    c.prepareWorld(null);
    assert.equal(c.warm, null, 'dropped');
    assert.equal(ctx.land.bars, 'hook', 'the twin\'s dispose did not reach the live hook');
    s.layers.dispose();
  } finally {
    host.FACTORIES.landbars = null;
  }
});

await ok('leaving_landbars_keeps_the_land_warm_the_own_ring_materials_are_compiled_while_the_spares_show_and_come_back_as_the_same_objects', async () => {
  Object.assign(host.FACTORIES, REAL);
  try {
    const s = stack('webgl2', { seed: 5, centre: null });
    const scenes = [];
    let gate = null; // a promise the compile waits on (null: it settles at once)
    s.gpu.compile = (scene) => { scenes.push(scene); return gate ?? Promise.resolve(); };
    s.layers.ctx.gpu = s.gpu;
    const ctx = s.layers.ctx;
    const land = s.layers.list.find((l) => l.name === 'land');
    s.step({ dt: 0 });
    const c = s.heroLayer.centre;
    if (c.shown === 'landbars') { c.swap('sphere'); s.step({ live: true }); }
    const own = land.object.children.map((m) => m.material);
    assert.ok(own.length > 0 && new Set(own).size === own.length, 'the land has its own ring materials');
    let disposed = 0;
    for (const m of own) m.addEventListener('dispose', () => disposed++);
    scenes.length = 0;
    c.swap('landbars');
    assert.equal(ctx.land.bars !== null, true, 'the land wears the bars hook');
    for (const m of land.object.children) assert.ok(!own.includes(m.material), 'a spare is on show');
    // the own materials are compiled, each once, on meshes in a scene of their own (not the live scene)
    const parked = scenes.filter((sc) => sc !== ctx.scene).flatMap((sc) => sc.children);
    assert.equal(parked.length, own.length, 'one parked mesh a ring');
    for (const m of own) assert.ok(parked.some((p) => p.material === m && p.visible), 'a compile reaches each own ring material');
    for (const p of parked) assert.ok(!ctx.scene.children.includes(p) && p.parent !== ctx.scene, 'and none of them is drawn');
    // the renderer makes a render object for each parked mesh, which lives until the mesh says dispose: the set is the land's, made once (a
    // refit parks a new one and lets the old go once the new compiled; leaving keeps it, its pipelines are the swap's; a later visit parks nothing)
    const letGo = new Set();
    const watch = (list) => { for (const p of list) p.addEventListener('dispose', () => letGo.add(p)); };
    watch(parked);
    // a refit of the rings while the spares show (a new grid for each) parks the own materials again on the new geometry
    const was = scenes.length;
    let open = null;
    gate = new Promise((r) => { open = r; });
    for (const m of land.object.children) m.geometry = m.geometry.clone();
    for (let i = 0; i < 20; i++) s.step({ live: true });
    const again = scenes.slice(was).filter((sc) => sc !== ctx.scene).flatMap((sc) => sc.children);
    assert.equal(again.length, own.length, 'compiled again after a refit');
    for (const p of again) assert.ok(land.object.children.some((m) => m.geometry === p.geometry), 'on the rings\' new geometry');
    await new Promise((r) => setTimeout(r, 0));
    assert.ok(!parked.some((p) => letGo.has(p)), 'the old set is held while the new one compiles (its pipelines are the swap\'s until then)');
    open();
    gate = null;
    await new Promise((r) => setTimeout(r, 0));
    assert.ok(parked.every((p) => letGo.has(p)), 'the meshes parked before the refit are let go once the new compiled');
    watch(again);
    // leaving: the own materials are the very objects back on the rings, none disposed, the hook let go
    c.swap('sphere');
    s.step({ live: true });
    assert.equal(ctx.land.bars, null, 'the hook is let go');
    assert.deepEqual(land.object.children.map((m) => m.material), own, 'the same material objects, in the same order');
    assert.equal(disposed, 0, 'none disposed');
    assert.ok(again.every((p) => !letGo.has(p)), 'leaving keeps the parked meshes (their pipelines are what the swap back finds)');
    // the world's hooks change in place (the build after a reseed: `applyWorld` rewires the same own materials, their graph is new): the next live
    // visit compiles it before the leave draws it, and the set parked before is let go after that compile
    const versions = own.map((m) => m.version);
    const before = scenes.length;
    ctx.world.vertex = (n) => n;
    ctx.world.colour = (n) => n;
    ctx.land.applyWorld();
    assert.ok(own.every((m, i) => m.version !== versions[i]), 'the own materials were rewired in place (the same objects, a new version)');
    c.swap('landbars');
    for (let i = 0; i < 5; i++) s.step({ live: true });
    const fresh = scenes.slice(before).filter((sc) => sc !== ctx.scene).flatMap((sc) => sc.children);
    for (const m of own) assert.ok(fresh.some((p) => p.material === m), 'a compile reaches each own material after the rewire');
    await new Promise((r) => setTimeout(r, 0));
    assert.ok(again.every((p) => letGo.has(p)), 'the set parked before the rewire is let go after the new compile');
    watch(fresh);
    c.swap('sphere');
    s.step({ live: true });
    assert.deepEqual(land.object.children.map((m) => m.material), own, 'the same material objects again');
    const compiled = scenes.length;
    c.swap('landbars');
    for (let i = 0; i < 5; i++) s.step({ live: true });
    assert.equal(scenes.length, compiled, 'a second visit parks and compiles nothing more (a visit leaves no render objects behind)');
    assert.ok(fresh.every((p) => !letGo.has(p)), 'and keeps the set');
    c.swap('sphere');
    s.step({ live: true });
    s.layers.dispose();
  } finally {
    Object.assign(host.FACTORIES, { ribbon: null, monolith: null, landbars: null });
  }
});

await ok('a_texture_the_twin_shares_with_the_live_kind_is_not_freed_after_a_take', () => {
  const shared = new T.Texture();
  let disposed = 0;
  shared.addEventListener('dispose', () => disposed++);
  const make = () => {
    const mesh = new T.Mesh(new T.BoxGeometry(1, 1, 1), new T.MeshBasicMaterial());
    mesh.material.map = shared;
    const object = new T.Group();
    object.add(mesh);
    return {
      name: 'ribbon', group: 'base', object,
      build() {},
      update() {},
      dispose() { mesh.geometry.dispose(); mesh.material.dispose(); },
      record() {},
    };
  };
  host.FACTORIES.ribbon = make;
  try {
    const s = stack('webgl2', { seed: 5, centre: null });
    s.step({ dt: 0 });
    s.heroLayer.centre.prepare('ribbon');
    s.step({ live: true, events: [{ type: 'vj-centre', name: 'ribbon' }] });
    assert.equal(s.heroLayer.centre.active, 'ribbon');
    for (let i = 0; i < 6; i++) s.step({ live: true });
    assert.equal(disposed, 0, 'a texture nothing asked to free stays');
    s.layers.dispose();
  } finally {
    host.FACTORIES.ribbon = REAL.ribbon;
  }
});

await ok('two_twins_holding_one_shared_resource_free_it_once_and_leave_its_dispose_whole', async () => {
  const geometry = new T.BoxGeometry(1, 1, 1);
  let freed = 0;
  geometry.addEventListener('dispose', () => freed++);
  const make = () => {
    const mesh = new T.Mesh(geometry, new T.MeshBasicMaterial());
    const object = new T.Group();
    object.add(mesh);
    return {
      name: 'ribbon', group: 'base', object,
      build() {},
      update() {},
      dispose() { geometry.dispose(); mesh.material.dispose(); },
      record() {},
    };
  };
  host.FACTORIES.ribbon = make;
  try {
    const s = stack('webgl2', { seed: 5, centre: null });
    const gates = [];
    s.gpu.compile = (scene) => (scene?.name === 'vg-beacons-parked' ? Promise.resolve() : new Promise((r) => { gates.push(r); }));
    s.layers.ctx.gpu = s.gpu;
    s.step({ dt: 0 });
    const c = s.heroLayer.centre;
    c.prepare('ribbon');
    take(s, 'ribbon');
    assert.equal(c.active, 'ribbon', 'twin A taken, lingering');
    c.prepareWorld('ground', 5, sectionOf(5, 'ribbon'));
    c.prepareWorld(null);
    assert.equal(gates.length, 2, 'twin B built and dropped mid-compile');
    assert.equal(freed, 0, 'held while both compile');
    gates[0]();
    await new Promise((r) => setTimeout(r, 0));
    for (let i = 0; i < 6; i++) s.step({ live: true });
    assert.equal(freed, 0, 'A released, B still holds it');
    gates[1]();
    await new Promise((r) => setTimeout(r, 0));
    for (let i = 0; i < 6; i++) s.step({ live: true });
    assert.equal(freed, 1, 'freed exactly once, when the last release came');
    assert.equal(Object.hasOwn(geometry, 'dispose'), false, 'its own dispose is back');
    geometry.dispose();
    assert.equal(freed, 2, 'a later dispose still frees');
    s.layers.dispose();
  } finally {
    host.FACTORIES.ribbon = REAL.ribbon;
  }
});

await ok('a_kind_warmed_for_the_vj_and_for_the_world_is_taken_once_and_the_other_twin_goes', () => {
  const log = [];
  host.FACTORIES.ribbon = fake('ribbon', log);
  try {
    const s = stack('webgl2', { seed: 5, centre: null });
    s.step({ dt: 0 });
    const c = s.heroLayer.centre;
    c.prepare('ribbon');
    c.prepareWorld('ground', 5, sectionOf(5, 'ribbon'));
    assert.equal(log.length, 2, 'both twins built');
    s.step({ live: true, events: [{ type: 'vj-centre', name: 'ribbon' }] });
    assert.equal(c.active, 'ribbon');
    assert.equal(log.length, 2, 'no live build');
    assert.equal(log[0].counts.disposed, 0, 'the VJ\'s twin is the instance');
    assert.equal(log[1].counts.disposed, 1, 'the world\'s is retired');
    assert.ok(s.heroLayer.object.children.includes(log[0].object) && !s.heroLayer.object.children.includes(log[1].object));
    c.swap('sphere');
    s.layers.dispose();
  } finally {
    host.FACTORIES.ribbon = REAL.ribbon;
  }
});

await ok('the_vjs_warm_and_the_worlds_twin_each_keep_their_own_slot', () => {
  const log = [];
  host.FACTORIES.ribbon = fake('ribbon', log);
  host.FACTORIES.monolith = fake('monolith', log);
  try {
    const seed = 5;
    let sections = 0;
    while (centreAt(seed, sections, 'sky') !== 'monolith') sections++;
    const s = stack('webgl2', { seed, centre: null });
    s.step({ dt: 0 });
    const c = s.heroLayer.centre;
    c.prepare('ribbon');
    c.prepareWorld('sky', seed, sections);
    assert.equal(log.length, 2, 'both built');
    assert.deepEqual(log.map((l) => l.counts.disposed), [0, 0], 'neither dropped the other');
    c.prepare(null);
    assert.deepEqual(log.map((l) => l.counts.disposed), [1, 0], 'the VJ let go of its own');
    assert.equal(c.warm && c.warm.name, 'monolith');
    c.prepare('ribbon');
    assert.equal(log.length, 3);
    assert.equal(log[1].counts.disposed, 0, 'the VJ asking again leaves the world\'s twin');
    c.prepareWorld(null);
    assert.deepEqual(log.map((l) => l.counts.disposed), [1, 1, 0], 'the world let go of its own');
    assert.equal(c.warm && c.warm.name, 'ribbon');
    s.layers.dispose();
  } finally {
    host.FACTORIES.ribbon = REAL.ribbon;
    host.FACTORIES.monolith = REAL.monolith;
  }
});

await ok('a_world_jump_takes_the_warm_the_layers_prepare_asked_for_instead_of_a_cold_build', async () => {
  const log = [];
  host.FACTORIES.ribbon = fake('ribbon', log);
  try {
    let seed = 1;
    while (centreAt(seed, 0, 'sky') !== 'ribbon' || centreAt(seed, 0, 'ground') === 'ribbon') seed++;
    const s = stack('webgl2', { seed, centre: null });
    let compiled = 0;
    s.gpu.compile = (scene) => { if (scene.children.some((o) => log.some((l) => l.object === o))) compiled++; return Promise.resolve(); };
    s.layers.ctx.gpu = s.gpu;
    s.step({ dt: 0 });
    s.step({ live: true });
    const c = s.heroLayer.centre;
    assert.equal(log.length, 0);
    s.layers.prepare('sky', seed);
    assert.deepEqual(c.warm && c.warm.name, 'ribbon', 'the next world\'s pick is built ahead');
    assert.equal(compiled, 1);
    await new Promise((r) => setTimeout(r, 0));
    s.layers.build(seed, 'sky');
    assert.equal(c.warm && c.warm.name, 'ribbon', 'the build keeps it');
    s.step({ dt: 0 });
    assert.equal(c.shown, 'ribbon');
    assert.equal(c.active, 'ribbon');
    assert.equal(c.warm, null);
    assert.equal(compiled, 1, 'no compile on the switch');
    assert.equal(log.length, 1, 'the twin is the instance: no live build');
    assert.equal(log[0].counts.built, 1);
    assert.ok(s.heroLayer.object.children.includes(log[0].object));
    // a build for another seed drops it
    s.layers.prepare('ground', seed);
    s.layers.prepare(null);
    assert.equal(c.warm, null);
    s.layers.dispose();
  } finally {
    host.FACTORIES.ribbon = REAL.ribbon;
  }
});

await ok('a_sphere_hidden_before_it_drew_is_compiled_once_held_until_it_draws_and_never_again', async () => {
  const log = [];
  host.FACTORIES.ribbon = fake('ribbon', log);
  try {
    // the seed's pick at section 3 of the ground is a kind with a module: the sphere is hidden at the first update, before it drew
    const seed = 1;
    // the scenes compiled that held the sphere's own geometry when they were compiled (a retired twin's scene is emptied)
    const compiledScenes = [];
    const ownOf = (s) => {
      const own = new Set();
      s.heroLayer.object.children[0].traverse((o) => { if (o.geometry) own.add(o.geometry); });
      return own;
    };
    const stackOf = (sections) => {
      const s = stack('webgl2', { seed, centre: null });
      const own = ownOf(s);
      s.gpu.compile = (scene) => {
        if (scene.children[0]?.children.some((o) => own.has(o.geometry))) compiledScenes.push(scene);
        return Promise.resolve();
      };
      s.layers.ctx.gpu = s.gpu;
      s.director.state.sections = sections;
      return s;
    };
    const sphereRoot = (s) => s.heroLayer.object.children[0];
    const sphereScenes = () => compiledScenes;
    const parts = (s) => {
      const out = [];
      sphereRoot(s).traverse((o) => { if (o.material) out.push(o); });
      return out;
    };
    // the sphere shown from the start is not compiled
    const shownFirst = stackOf(0);
    shownFirst.step({ dt: 0 });
    assert.equal(shownFirst.heroLayer.centre.shown, 'sphere');
    assert.equal(sphereScenes().length, 0, 'nothing compiled while the sphere shows');
    shownFirst.layers.dispose();
    const s = stackOf(3);
    // the gpu the host reads has a renderer that tracks its target, as a compile of three's leaves it (set back to the one it was
    // asked under); the land, which draws into targets of its own, is off
    let target = null;
    const renderer = Object.create(s.gpu.renderer);
    renderer.getRenderTarget = () => target;
    renderer.setRenderTarget = (t) => { target = t; };
    const own = ownOf(s);
    renderer.compileAsync = (scene) => {
      const asked = target;
      if (scene.children[0]?.children.some((o) => own.has(o.geometry))) compiledScenes.push(scene);
      return Promise.resolve().then(() => { target = asked; });
    };
    s.layers.ctx.gpu = { ...s.gpu, renderer, compile: s.gpu.compile };
    s.layers.setOff(['land']);
    const before = renderer.getRenderTarget();
    s.step({ dt: 0 });
    await new Promise((r) => setTimeout(r, 0));
    const c = s.heroLayer.centre;
    assert.equal(c.shown, 'ribbon');
    const scenes = sphereScenes();
    assert.equal(scenes.length, 1, 'the sphere is compiled once');
    assert.ok(scenes[0] !== s.layers.ctx.scene, 'on a stage scene, not the live one');
    assert.equal(renderer.getRenderTarget(), before, 'the renderer\'s target is the one it had');
    const live = new Set();
    const mats = new Set();
    for (const o of parts(s)) { live.add(o.geometry); mats.add(o.material); }
    const clones = scenes[0].children[0].children;
    assert.ok(clones.length > 0);
    for (const o of clones) {
      assert.ok(o.visible, 'visible while compiled');
      assert.ok(live.has(o.geometry) && mats.has(o.material), 'the sphere\'s own geometry and material');
    }
    assert.ok(!sphereRoot(s).children.some((o) => clones.includes(o)), 'not in the layer');
    assert.ok(c.sphereWarm, 'the compile is held');
    let freed = 0;
    for (const o of clones) o.addEventListener('dispose', () => freed++);
    // the VJ swaps back: the twin is taken and stays until a live part has drawn
    s.step({ live: true, events: [{ type: 'vj-centre', name: 'sphere' }] });
    assert.equal(c.shown, 'sphere');
    assert.equal(c.sphereWarm, null);
    const live2 = parts(s);
    for (let i = 0; i < 6; i++) {
      for (const o of live2) o.visible = false;
      s.step({ live: true });
    }
    assert.equal(freed, 0, 'held while no part of the live sphere draws');
    live2[0].visible = true;
    for (let i = 0; i < 6; i++) s.step({ live: true });
    assert.equal(freed, clones.length, 'freed after the live sphere has drawn');
    assert.equal(renderer.getRenderTarget(), before, 'and the target is still the renderer\'s own');
    // it has drawn: whatever takes the centre again, and the next world's pick, compile nothing for it
    take(s, 'ribbon');
    c.prepareWorld('sky', seed, 0);
    c.prepare('sphere');
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(sphereScenes().length, 1, 'a drawn sphere is not compiled again');
    assert.equal(c.sphereWarm, null);
    s.layers.dispose();
  } finally {
    host.FACTORIES.ribbon = REAL.ribbon;
  }
});

await ok('a_swap_clears_the_record_of_the_last_kind_and_the_sphere_comes_back_fresh', () => {
  const minimal = () => ({
    name: 'ribbon', group: 'base', object: new T.Group(), build() {}, update() {}, dispose() {},
    record(out) { out.t = 1; out.hs = 2; },
  });
  host.FACTORIES.ribbon = minimal;
  try {
    const s = stack('webgl2', { seed: 5, centre: null });
    s.step({ dt: 0 });
    s.heroLayer.probe().state.plan.to(7);
    for (let i = 0; i < 40; i++) s.step({ live: true });
    const rec = s.layers.ctx.hero;
    assert.ok(rec.swarm > 0 && rec.foc > 1 && rec.sdt > 0, `the sphere feeds numbers: ${JSON.stringify(rec)}`);
    const before = s.heroLayer.probe().state;
    s.heroLayer.centre.swap('ribbon');
    s.step({ live: true });
    assert.equal(s.layers.ctx.hero, rec, 'in place');
    assert.deepEqual([rec.swarm, rec.kick, rec.lift, rec.form, rec.px, rec.foc, rec.sdt], [0, 0, 0, 0, 1, 1, 0]);
    assert.deepEqual(rec.pos, [0, 0, 0]);
    s.heroLayer.centre.swap('sphere');
    assert.ok(s.heroLayer.probe().state !== before, 'the sphere is built fresh: no glide from its old eased state');
    s.step({ live: true });
    assert.ok(Number.isFinite(rec.hs) && rec.foc > 1);
    const empty = createHeroRecord();
    centre.resetHeroRecord(rec);
    assert.deepEqual(JSON.parse(JSON.stringify(rec)), JSON.parse(JSON.stringify(empty)));
  } finally {
    host.FACTORIES.ribbon = REAL.ribbon;
  }
});

// ------------------------------------------------------------------------------------------- the VJ's cue
await ok('the_cue_warms_the_next_kind_a_bar_ahead_swaps_on_a_downbeat_and_resyncs_on_a_world_or_seed_change', () => {
  const seed = 5;
  const sections = sectionOf(seed, 'ribbon');
  const prior = centreAt(seed, sections - 1, 'ground');
  const cue = createCentreCue();
  const out = cue.out;
  cue.step(seed, sections - 1, 'ground', true);
  assert.equal(out.swap, undefined, 'the first step syncs');
  assert.equal(cue.out, out, 'one object, written in place');
  // before the section changes the cue names what the next one shows
  const next = centreAt(seed, sections, 'ground');
  assert.equal(next, 'ribbon');
  cue.reset();
  cue.step(seed, sections - 1, 'ground', false);
  const c1 = cue.step(seed, sections - 1, 'ground', true);
  assert.equal(c1.swap, undefined);
  assert.equal(c1.warm, 'ribbon', 'announced a bar ahead');
  assert.equal(cue.step(seed, sections - 1, 'ground', true).warm, undefined, 'once');
  // the section changes mid-bar: nothing until the downbeat
  assert.equal(cue.step(seed, sections, 'ground', false).swap, undefined);
  const c2 = cue.step(seed, sections, 'ground', true);
  assert.equal(c2.swap, 'ribbon');
  assert.equal(cue.step(seed, sections, 'ground', true).swap, undefined, 'once');
  assert.notEqual(prior, 'ribbon');
  // a world change resyncs with no swap
  cue.step(seed, sections, 'sky', true);
  assert.equal(out.swap, undefined);
  assert.equal(cue.step(seed, sections, 'sky', true).swap, undefined);
  // another seed too
  cue.step(seed + 1, sections, 'sky', true);
  assert.equal(out.swap, undefined);
  // forced: silent
  for (let s = 0; s < 30; s++) assert.deepEqual([cue.step(seed, s, 'ground', true, 'ribbon').swap, out.warm], [undefined, undefined]);
});

/** The conductor stepped at 30 a second on a hand-made director at 120 bpm whose section count rises every 16 s. */
function play({
  seed = 5, seconds = 400, level = 1, force = null, centreWord: word = null, world = null, place = undefined, loud = 0.6, every = 16,
} = {}) {
  const vj = createVj({
    seed, memory: createMemory(), force, world,
  });
  const d = {
    seed, beat: 0.01, bpm: 120, section: 'groove', sections: 0, peak: 0, fade: 1, fadeDir: 0, world: 0, still: false, trackFade: false,
    groove: { energy: 0.6, kick: 0, snare: 0, hat: 0 }, worldSeed: (w) => seed + w * 1.3, worldKind: place,
  };
  const values = { loud, flux: 0.2 };
  const out = [];
  const dt = 1 / 30;
  for (let i = 0; i < seconds * 30; i++) {
    d.beat += (dt * d.bpm) / 60;
    d.sections = Math.floor((i * dt) / every);
    const events = [];
    vj.step(dt, {
      director: d, values, events, level, afford: { drift: 1, vjfx: true }, wallMs: i * dt * 1000, gapS: 0, jump: () => {}, cover: false, centre: word,
    });
    for (const e of events) out.push({ at: i * dt, beat: d.beat, sections: d.sections, hit: vj.V.hit.kind, under: vj.V.warp.kind ?? vj.V.journey.kind, ...e });
  }
  return { out, d };
}

/** The white hits that are the centre cue's: a flash warp (a world change) makes its own white. */
const centreWhites = (out) => out.filter((e) => e.type === 'vj-hit' && e.kind === 'white' && !out.some((c) => c.type === 'vj-warp' && c.kind === 'flash' && c.at === e.at));

await ok('the_conductor_swaps_on_a_downbeat_under_a_white_flash_at_its_peak_after_warming_a_bar_ahead', () => {
  const { out } = play({ seed: 5, seconds: 400 });
  const swaps = out.filter((e) => e.type === 'vj-centre');
  const warms = out.filter((e) => e.type === 'vj-centre-warm');
  assert.ok(swaps.length >= 5, `swaps: ${swaps.length}`);
  for (const e of swaps) {
    assert.ok(CENTRES.includes(e.name));
    assert.equal(e.name, centreAt(5, e.sections, 'ground'), 'the swap is the section\'s pick');
    if (!e.under) assert.equal(e.hit, 'white', 'under a white flash'); // under a world change it goes out at once, with no flash
  }
  // each flash is the conductor's: a white hit starts on a downbeat step, the swap follows within a beat
  const flashes = centreWhites(out);
  for (const e of swaps.filter((x) => !x.under)) {
    const start = flashes.filter((f) => f.at <= e.at && e.at - f.at < 0.25).length;
    assert.ok(start >= 1, `a flash started just before the swap at ${e.at}`);
  }
  for (const f of flashes.slice(0, 40)) {
    const beat = f.beat % 4;
    assert.ok(beat < 0.2 || beat > 3.95 || out.some((e) => e.type === 'vj-centre' && Math.abs(e.at - f.at) < 0.3), `a flash on a downbeat (${beat.toFixed(2)})`);
  }
  // a warm for a kind comes before its swap, and none names the sphere
  for (const w of warms) assert.ok(w.name === null || (CENTRES.includes(w.name) && w.name !== 'sphere'), `warm ${w.name}`);
  for (const e of swaps.filter((s) => s.name !== 'sphere')) {
    const before = warms.filter((w) => w.at < e.at).at(-1);
    assert.ok(before && before.name === e.name, `${e.name} was warmed before its swap at ${e.at}`);
    assert.ok(e.at - before.at >= 1.9, `a bar ahead (${(e.at - before.at).toFixed(2)} s)`);
  }
  // no two swaps in a row to the same kind
  for (let i = 1; i < swaps.length; i++) assert.notEqual(swaps[i].name, swaps[i - 1].name);
});

await ok('the_cue_is_quiet_at_still_in_silence_and_under_forced_words_and_cues_no_flash_then', () => {
  const still = play({ seed: 5, level: 0 });
  assert.equal(still.out.filter((e) => e.type === 'vj-hit').length, 0, 'no flash at Still');
  assert.ok(still.out.filter((e) => e.type === 'vj-centre').length >= 5, 'the swaps still come, with no flash');
  const silent = play({ seed: 5, loud: 0.001 });
  assert.equal(silent.out.filter((e) => e.type === 'vj-hit').length, 0, 'no flash in silence');
  const forced = play({ seed: 5, centreWord: 'ribbon' });
  assert.equal(forced.out.filter((e) => e.type === 'vj-centre' || e.type === 'vj-centre-warm').length, 0);
  assert.equal(centreWhites(forced.out).length, 0);
  const hold = play({ seed: 5, force: { hit: 'strobe' } });
  assert.equal(centreWhites(hold.out).length, 0, 'forced words get no centre flash');
  const calm = play({ seed: 5, level: 0.5 });
  assert.ok(calm.out.filter((e) => e.type === 'vj-centre').length >= 5);
});

await ok('every_swap_of_the_real_conductor_and_the_real_layers_comes_under_its_flash', () => {
  const info = console.info;
  console.info = () => {};
  try {
    const seed = 5;
    const s = stack('webgl2', { seed });
    const d = s.director.state;
    Object.assign(d, {
      bpm: 120, beat: 0.01, section: 'groove', sections: 0, peak: 0, fade: 1, fadeDir: 0, world: 0, still: false, trackFade: false,
      groove: { energy: 0.6, kick: 0, snare: 0, hat: 0 }, worldSeed: (w) => seed + w * 1.3,
      // every world is a ground, as the host's: the jump here moves nothing, so the conductor and the layers agree
      worldAt: (w) => ({ kind: 'ground', seed: seed + w * 1.3 }),
    });
    const vj = createVj({ seed, memory: createMemory() });
    const dt = 1 / 30;
    s.step({ dt: 0 });
    let swaps = 0;
    const strengths = [];
    for (let i = 0; i < 150 * 30; i++) {
      d.beat += (dt * d.bpm) / 60;
      d.sections = Math.floor((i * dt) / 16);
      const events = [];
      vj.step(dt, {
        director: d, values: { loud: 0.6, flux: 0.2 }, events, level: 1, afford: { drift: 1, vjfx: true }, wallMs: i * dt * 1000, gapS: 0, jump: () => {}, cover: false, centre: null,
      });
      const was = s.heroLayer.centre.shown;
      s.step({ dt, live: true, events });
      if (s.heroLayer.centre.shown !== was) {
        swaps++;
        const hit = vj.V.hit;
        const k = hit.kind === 'white' ? hitEnvelope('white', hit.age, hit.dur, 1) * (hit.k ?? 1) : 0;
        if (!vj.V.warp.kind && !vj.V.journey.kind) strengths.push(k); // (under a world change the swap goes out at once, with no flash of its own)
        assert.ok(events.some((e) => e.type === 'vj-centre'), `the swap at ${(i * dt).toFixed(2)} s was the VJ's ask, not the host's fallback`);
      }
    }
    assert.ok(swaps >= 4, `swaps: ${swaps}`);
    assert.ok(strengths.length >= 3, `swaps under a flash: ${strengths.length}`);
    for (const k of strengths) assert.ok(k >= 0.5, `the flash is at ${k.toFixed(2)} on the swap frame`);
  } finally {
    console.info = info;
  }
});

await ok('the_centre_flash_draws_from_its_own_stream_so_no_other_vj_pick_moves', () => {
  const key = (e) => `${e.type}:${e.kind ?? e.cat ?? e.part ?? ''}:${e.item ?? ''}`;
  const picks = (o) => {
    const evs = o.out;
    return evs.filter((e) => e.at < 500 && !e.type.startsWith('vj-centre')
      && !(e.type === 'vj-hit' && e.kind === 'white' && evs.some((c) => c.type === 'vj-centre' && c.at >= e.at && c.at - e.at < 0.1)))
      .map((e) => `${e.at.toFixed(2)} ${key(e)}`);
  };
  const free = picks(play({ seed: 5, seconds: 540 }));
  const held = picks(play({ seed: 5, seconds: 500, centreWord: 'ribbon' }));
  assert.ok(free.length > 6, `picks: ${free.length}`);
  assert.deepEqual(free, held, 'the VJ\'s other events are the same with and without the swap flashes');
});

await ok('the_conductor_swaps_only_to_kinds_and_a_sky_world_never_swaps_to_landbars', () => {
  const { out } = play({ seed: 9, seconds: 600 });
  const swaps = out.filter((e) => e.type === 'vj-centre');
  assert.ok(swaps.length > 0);
  for (const e of swaps) assert.ok(CENTRES.includes(e.name));
  const jump = play({ seed: 5, seconds: 100, world: 'sky' });
  for (const e of jump.out.filter((x) => x.type === 'vj-centre')) assert.notEqual(e.name, 'landbars');
});

await ok('the_vj_the_host_and_the_layers_all_pick_for_the_drawn_place_on_show_and_not_for_its_world', () => {
  // the VJ: the stairs' own picks, where the ground's would have asked for the ground bars
  const seed = 5;
  const ground = play({ seed }).out.filter((e) => e.type === 'vj-centre' && e.name === 'landbars');
  assert.ok(ground.length > 0, 'the ground of this seed asks for them');
  const swaps = play({ seed, place: 'stairs' }).out.filter((e) => e.type === 'vj-centre');
  assert.ok(swaps.length >= 5, `swaps: ${swaps.length}`);
  for (const e of swaps) assert.equal(e.name, centreAt(seed, e.sections, 'stairs'), `section ${e.sections}`);
  // the host: the section's pick in the place on show
  const sections = sectionOf(seed, 'landbars');
  const s = stack('webgl2', { seed });
  s.layers.ctx.world.place = 'stairs';
  s.director.state.sections = sections;
  s.step({ dt: 0 });
  assert.equal(s.heroLayer.centre.want, centreAt(seed, sections, 'stairs'));
  // the layers: the kind made ahead for a visit to the stairs
  const asked = [];
  const real = s.heroLayer.centre.prepareWorld;
  s.heroLayer.centre.prepareWorld = (kind, ...rest) => { asked.push(kind); return real(kind, ...rest); };
  s.layers.prepare('stairs', seed);
  assert.deepEqual(asked, ['stairs']);
  s.layers.dispose();
});

// ------------------------------------------------------------------------ the world change's twin, many seeds and drops
/** Stub kinds that count their builds on the live context (a build with no twin is a cold one on the switch frame). */
function countingKinds() {
  const live = [];
  const make = (name) => (ctx) => ({
    name, group: 'base', object: new T.Group(),
    build() { if (ctx.live !== true) live.push(name); },
    update() {}, dispose() {}, free() {}, record(out) { out.t = 0; out.hs = 1; },
  });
  for (const name of ['ribbon', 'monolith', 'landbars']) host.FACTORIES[name] = make(name);
  return live;
}

/** One world change: the host is told `prepare` (as scene-wire does for a `vj-prepare`) in `before`, the director then
 * moves by `between` (a frame is updated in it, or the switch is the next frame), and the layers build the new world and update once. Returns whether the switch frame built the
 * kind cold (a pick that is not the sphere and had no twin). */
function switchFrame({
  seed, to, kind, before, between, stepBetween = true, frames = 0, vj,
}) {
  const live = countingKinds();
  const s = stack('webgl2', { seed, centre: null });
  s.director.state.sections = before.sections;
  s.director.state.section = before.section;
  s.step({ dt: 0, vj });
  s.step({ live: true, vj });
  s.layers.prepare(kind, to);
  for (let i = 0; i < frames; i++) s.step({ live: true, vj });
  s.director.state.sections = between.sections;
  s.director.state.section = between.section;
  if (stepBetween) s.step({ live: true, vj });
  const warm = s.heroLayer.centre.warm?.name ?? null;
  live.length = 0;
  s.director.state.sections = between.sections;
  s.layers.build(to, kind);
  s.step({ dt: 0, vj });
  const pick = centreAt(to, between.sections, kind);
  const cold = pick !== 'sphere' && warm !== pick;
  assert.equal(s.heroLayer.centre.shown, pick, 'the first frame shows the section\'s pick');
  s.layers.dispose();
  return cold;
}

await ok('a_drop_cut_prepared_in_the_build_has_the_twin_of_the_drops_pick_and_builds_nothing_cold_on_the_switch_frame', async () => {
  let cold = 0;
  let alternatives = 0;
  try {
    for (let seed = 1; seed <= 40; seed++) {
      for (const kind of ['ground', 'sky', 'grid']) {
        await tick();
        const n0 = seed % 5;
        const to = seed + 100;
        if (centreAt(to, n0 + 1, kind) !== 'sphere') alternatives++;
        if (switchFrame({
          seed, to, kind, before: { sections: n0, section: 'build' }, between: { sections: n0 + 1, section: 'drop' }, stepBetween: false, frames: 5,
        })) cold++;
      }
    }
  } finally {
    Object.assign(host.FACTORIES, { ribbon: null, monolith: null, landbars: null });
  }
  assert.ok(alternatives > 20, `the sim meets alternatives (${alternatives})`);
  assert.equal(cold, 0, 'cold centre builds on switch frames');
});

await ok('a_section_change_while_a_world_waits_makes_the_twin_again_for_the_new_pick', async () => {
  let cold = 0;
  try {
    for (let seed = 1; seed <= 40; seed++) {
      for (const kind of ['ground', 'sky', 'grid']) {
        await tick();
        const n0 = seed % 5;
        if (switchFrame({
          seed, to: seed + 100, kind, before: { sections: n0, section: 'drop' }, between: { sections: n0 + 1, section: 'break' },
        })) cold++;
      }
    }
  } finally {
    Object.assign(host.FACTORIES, { ribbon: null, monolith: null, landbars: null });
  }
  assert.equal(cold, 0, 'cold centre builds on switch frames');
});

await ok('a_drops_world_change_stays_on_the_drop_with_a_world_prepared_ahead', async () => {
  const { createFeed } = await load('scene-wire.js');
  const { levelOf } = await load('layers/light-rig.js');
  const { heardOf, songOf } = await import('./fixtures/vj-songs.mjs');
  const { TUNING } = await load('vj/conductor.js');
  const { SCENE } = await load('vj/scenes.js');
  const was = { ...TUNING, warp: { ...TUNING.warp } };
  Object.assign(TUNING.warp, { cap: 99, start: 99 });
  const sceneWas = { minBars: SCENE.minBars, dropBars: SCENE.dropBars, maxBars: SCENE.maxBars };
  Object.assign(SCENE, { minBars: [2, 2], dropBars: 2, maxBars: 999 }); // every drop is past its scene's least
  let drops = 0;
  let onEntry = 0;
  try {
    for (const [seed, songKind] of [1, 2, 3, 4, 5, 6].flatMap((x) => ['edm', 'dense'].map((k) => [x, k]))) {
      const feed = createFeed({ force: null });
      const level = levelOf('full');
      const song = songOf(songKind, { seed, bars: songKind === 'edm' ? null : 64 });
      let first = true;
      let now = 0;
      const starts = [];
      const dropAt = [];
      const ready = new Set();
      let readyAt = -99; // the last step the scene was past its least
      for (const step of song.steps(30)) {
        if (first) { feed.director.state.seed = seed * 5.1; first = false; }
        now = step.t;
        const d = feed.director.state;
        const evs = feed.director.step(step.dt, heardOf(step, now));
        const section = evs.some((e) => e.type === 'section' && e.section === 'drop');
        feed.vj.step(step.dt, {
          director: d, values: step.values, events: evs, level, afford: { drift: 1, vjfx: true }, wallMs: now * 1000,
          jump: (index, cover) => feed.director.jump(index, cover, null),
        });
        if (feed.vj.scenes.ready()) readyAt = now;
        for (const e of evs) {
          if (e.type === 'vj-warp' || e.type === 'vj-journey') starts.push(now);
          if (e.type === 'vj-part' && e.part === 'drop' && section) {
            dropAt.push(now);
            // the scene is past its least (now, or in the bars before: the world may change on the drop's downbeat, ahead of this event): this drop may change the world
            if (feed.vj.scenes.ready() || now - readyAt <= 3.6 + 2 * 240 / song.bpm) ready.add(now);
          }
        }
      }
      for (const t of dropAt) {
        if (ready.has(t)) {
          drops++;
          // the change starts on the drop's first downbeat from the beat grid: the director's pending phase (3.5 s, and a bar or two of loudness building before it) comes before its `section` event
          if (starts.some((x) => x <= t && x >= t - 3.6 - 2 * 240 / song.bpm)) onEntry++;
        }
        // never a change that comes later in the drop's four bars instead (but the drop's first bar, a phrase boundary of the scene clock)
        assert.ok(!starts.some((x) => x > t + 1.5 * 240 / song.bpm && x < t + 4 * 240 / song.bpm), `seed ${seed} ${songKind}: a change late in the drop at ${t.toFixed(1)}`);
      }
    }
  } finally {
    Object.assign(TUNING, was);
    Object.assign(SCENE, sceneWas);
  }
  assert.ok(drops >= 3, `the sim meets drops past their scene's least (${drops})`);
  assert.ok(onEntry >= drops * 0.8, `${onEntry} of ${drops} drops change the world on their downbeat`);
});

await ok('a_drop_out_of_a_break_has_the_twin_of_its_pick_made_before_the_drop_and_the_build_is_not_held', async () => {
  let alts = 0;
  let atEntry = 0;
  let held = 0;
  try {
    for (let seed = 1; seed <= 40; seed++) {
      for (const kind of ['ground', 'sky', 'grid']) {
        countingKinds();
        const n0 = seed % 5;
        const to = seed + 100;
        const dropPick = centreAt(to, n0 + 1, kind);
        if (dropPick === 'sphere' || dropPick === centreAt(to, n0, kind)) continue;
        alts++;
        const s = stack('webgl2', { seed, centre: null });
        let compiles = 0;
        const gates = [];
        s.gpu.compile = () => { compiles++; return new Promise((r) => { gates.push(r); }); };
        s.layers.ctx.gpu = s.gpu;
        s.director.state.sections = n0;
        s.director.state.section = 'break';
        s.step({ dt: 0 });
        s.step({ live: true });
        s.layers.prepare(kind, to);
        for (let i = 0; i < 10; i++) s.step({ live: true });
        // the director announces the drop a few seconds before it lands
        s.director.state.pending = 'drop';
        for (let i = 0; i < 30; i++) s.step({ live: true });
        gates.forEach((g) => g());
        await new Promise((r) => setTimeout(r, 0));
        const before = compiles;
        s.director.state.pending = null;
        s.director.state.sections = n0 + 1;
        s.director.state.section = 'drop';
        s.step({ live: true });
        if (compiles > before) atEntry++;
        if (s.layers.waiting(to, kind)) held++;
        s.layers.dispose();
      }
    }
  } finally {
    Object.assign(host.FACTORIES, { ribbon: null, monolith: null, landbars: null });
  }
  console.log(`drop cuts over 40 seeds x 3 worlds: ${alts} with a new twin, ${atEntry} twins built on the drop, ${held} builds held`);
  assert.ok(alts > 20, `the sim meets alternatives (${alts})`);
  assert.equal(atEntry, 0, 'twins built on the drop\'s first frame');
  assert.equal(held, 0, 'builds held at the drop');
});

await ok('the_switch_waits_for_the_centres_twin_compile_made_at_a_section_change', async () => {
  const seed = 5;
  let n0 = 0;
  while (centreAt(seed + 100, n0 + 1, 'sky') === 'sphere' || centreAt(seed + 100, n0 + 1, 'sky') === centreAt(seed + 100, n0, 'sky')) n0++;
  const live = countingKinds();
  const gates = [];
  try {
    const s = stack('webgl2', { seed, centre: null });
    s.gpu.compile = () => new Promise((r) => { gates.push(r); });
    s.layers.ctx.gpu = s.gpu;
    s.director.state.sections = n0;
    s.director.state.section = 'break';
    s.step({ dt: 0 });
    s.step({ live: true });
    s.layers.prepare('sky', seed + 100);
    gates.forEach((g) => g());
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(s.layers.waiting(seed + 100, 'sky'), false, 'everything made ahead has compiled');
    const made = gates.length;
    s.director.state.sections = n0 + 1;
    s.director.state.section = 'drop';
    s.step({ live: true });
    assert.ok(gates.length > made, 'the section change made the twin of the drop\'s pick again');
    assert.equal(s.layers.waiting(seed + 100, 'sky'), true, 'that twin is compiling: the build waits');
    gates.slice(made).forEach((g) => g());
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(s.heroLayer.centre.warm.ready, true);
    assert.equal(s.layers.waiting(seed + 100, 'sky'), false, 'compiled: the switch goes');
    live.length = 0;
    s.layers.build(seed + 100, 'sky');
    s.step({ dt: 0 });
    assert.equal(s.heroLayer.centre.shown, centreAt(seed + 100, n0 + 1, 'sky'));
    s.layers.dispose();
  } finally {
    Object.assign(host.FACTORIES, { ribbon: null, monolith: null, landbars: null });
  }
});

// ----------------------------------------------------------------------- a made-ahead take adopts its twin (real kinds)
await ok('a_prepared_take_of_every_kind_shows_the_twins_objects_and_materials_for_the_vj_and_for_a_world_change', () => {
  Object.assign(host.FACTORIES, REAL);
  try {
    const meshesOf = (root) => {
      const out = [];
      root.traverse((o) => { if (o.material) out.push(o); });
      return out;
    };
    for (const via of ['vj', 'world']) {
      for (const kind of ['ribbon', 'monolith', 'landbars']) {
        const seed = 5;
        const sections = sectionOf(seed, kind);
        const s = stack('webgl2', { seed, centre: null });
        const scenes = [];
        s.gpu.compile = (scene) => { scenes.push(scene); return Promise.resolve(); };
        s.layers.ctx.gpu = s.gpu;
        s.director.state.sections = sections;
        s.step({ dt: 0 });
        s.step({ dt: 0 });
        const c = s.heroLayer.centre;
        if (c.shown === kind) { c.swap('sphere'); s.step({ live: true }); }
        scenes.length = 0;
        if (via === 'vj') c.prepare(kind);
        else {
          s.layers.prepare('ground', seed + 1);
          c.prepareWorld('ground', seed + 1, sectionOf(seed + 1, kind));
        }
        assert.equal(c.warm?.name, kind, `${via} ${kind}: built ahead`);
        const twinParts = scenes.flatMap((sc) => meshesOf(sc));
        assert.ok(twinParts.length > 0, `${via} ${kind}: the twin has drawn parts`);
        const twinObjects = new Set(twinParts);
        const twinMaterials = new Set(twinParts.map((o) => o.material));
        if (via === 'vj') take(s, kind);
        else {
          s.director.state.sections = sectionOf(seed + 1, kind);
          s.layers.build(seed + 1, 'ground');
          s.step({ dt: 0 });
        }
        assert.equal(c.active, kind, `${via} ${kind}: shown`);
        // the layer's parts besides the sphere's (the first child)
        const live = s.heroLayer.object.children.slice(1).flatMap((o) => meshesOf(o));
        assert.ok(live.length > 0, `${via} ${kind}: the layer draws parts`);
        for (const o of live) {
          assert.ok(twinObjects.has(o), `${via} ${kind}: a drawn part is the object the twin compiled`);
          assert.ok(twinMaterials.has(o.material), `${via} ${kind}: and wears the material the twin compiled`);
        }
        if (kind === 'landbars') {
          const rings = s.layers.list.find((l) => l.name === 'land').object.children;
          for (const m of rings) assert.ok(twinMaterials.has(m.material), `${via} ${kind}: each land ring wears a spare the twin compiled`);
        }
        s.layers.dispose();
      }
    }
  } finally {
    Object.assign(host.FACTORIES, { ribbon: null, monolith: null, landbars: null });
  }
});

const quiet = () => Object.assign(host.FACTORIES, { ribbon: null, monolith: null, landbars: null });
const { createFeed: feedOf } = await load('scene-wire.js');
/** A real VJ state (the layers read much of it) with its own part, warp and journey set. */
const vjOf = (part, warp = '', journey = '') => {
  const V = feedOf({ force: null }).vj.V;
  V.part = part;
  V.warp.kind = warp;
  V.journey.kind = journey;
  return V;
};

await ok('a_world_change_in_a_director_build_the_vj_calls_a_groove_takes_the_twins_pick', async () => {
  let cold = 0;
  let alternatives = 0;
  try {
    for (let seed = 1; seed <= 40; seed++) {
      for (const kind of ['ground', 'sky', 'grid']) {
        await tick();
        const n0 = seed % 5;
        if (centreAt(seed + 100, n0, kind) !== 'sphere') alternatives++;
        const at = { sections: n0, section: 'build' };
        if (switchFrame({
          seed, to: seed + 100, kind, before: at, between: at, frames: 5, vj: vjOf('groove'),
        })) cold++;
      }
    }
  } finally {
    quiet();
  }
  assert.ok(alternatives > 20, `the sim meets alternatives (${alternatives})`);
  assert.equal(cold, 0, 'cold centre builds on switch frames');
});

await ok('a_warp_under_way_while_the_section_flips_into_build_lands_in_the_section_on_show', async () => {
  let cold = 0;
  try {
    for (let seed = 1; seed <= 40; seed++) {
      for (const kind of ['ground', 'sky', 'grid']) {
        await tick();
        const n0 = seed % 5;
        if (switchFrame({
          seed, to: seed + 100, kind, before: { sections: n0, section: 'break' }, between: { sections: n0 + 1, section: 'build' },
          vj: vjOf('groove', 'streaks'),
        })) cold++;
        if (switchFrame({
          seed, to: seed + 100, kind, before: { sections: n0, section: 'break' }, between: { sections: n0 + 1, section: 'build' },
          vj: vjOf('groove', '', 'tunnel'),
        })) cold++;
      }
    }
  } finally {
    quiet();
  }
  assert.equal(cold, 0, 'cold centre builds on switch frames');
});

await ok('landsIn_counts_a_section_on_only_for_the_vjs_build_or_a_pending_drop_and_never_in_a_warp_or_journey', () => {
  const { landsIn } = host;
  assert.equal(landsIn({ sections: 3, section: 'build' }), 4, 'no VJ: a director build counts');
  assert.equal(landsIn({ sections: 3, section: 'build' }, vjOf('groove')), 3);
  assert.equal(landsIn({ sections: 3, section: 'build' }, vjOf('build')), 4);
  assert.equal(landsIn({ sections: 3, section: 'break', pending: 'drop' }, vjOf('groove')), 4);
  assert.equal(landsIn({ sections: 3, section: 'build', pending: 'drop' }, vjOf('build', 'streaks')), 3);
  assert.equal(landsIn({ sections: 3, section: 'break', pending: 'drop' }, vjOf('build', '', 'tunnel')), 3);
});

await ok('a_song_sim_of_the_real_director_and_vj_takes_the_twins_pick_at_every_world_change', async () => {
  const { createFeed } = await load('scene-wire.js');
  const { levelOf } = await load('layers/light-rig.js');
  const { heardOf, songOf } = await import('./fixtures/vj-songs.mjs');
  const counts = {};
  for (const songKind of ['edm', 'flat', 'dense']) {
    counts[songKind] = { switches: 0, cold: 0 };
    for (let seed = 1; seed <= 8; seed++) {
      const feed = createFeed({ force: null });
      const level = levelOf('full');
      const song = songOf(songKind, { seed, bars: songKind === 'edm' ? null : 256 });
      let first = true;
      for (const step of song.steps(30)) {
        const d = feed.director.state;
        if (first) { d.seed = seed * 5.1; first = false; }
        const lands = host.landsIn(d, feed.vj.V);
        const was = d.seed;
        const events = feed.director.step(step.dt, heardOf(step));
        feed.vj.step(step.dt, {
          director: d, values: step.values, events, level, afford: { drift: 1, vjfx: true }, wallMs: step.t * 1000,
          jump: (index, cover, kind) => feed.director.jump?.(index, cover, events, kind),
        });
        if (d.seed !== was && events.some((e) => e.type === 'reseed' && e.jump)) {
          const kind = d.worldKind ?? 'ground';
          const pick = centreAt(d.seed, d.sections, kind);
          counts[songKind].switches++;
          if (pick !== 'sphere' && pick !== centreAt(d.seed, lands, kind)) counts[songKind].cold++;
        }
      }
    }
  }
  console.log(`song sim world changes (switches, cold): ${JSON.stringify(counts)}`);
  for (const [k, c] of Object.entries(counts)) {
    assert.ok(c.switches >= 8, `${k}: the sim meets switches (${c.switches})`);
    assert.equal(c.cold, 0, `${k}: cold centre builds on switch frames`);
  }
});

await ok('a_forced_centre_word_prepares_the_forced_kind_so_a_world_change_builds_nothing_cold', () => {
  const live = countingKinds();
  try {
    for (const word of ['ribbon', 'monolith']) {
      const s = stack('webgl2', { seed: 5, centre: word });
      s.step({ dt: 0 });
      s.step({ live: true });
      live.length = 0;
      s.layers.prepare('ground', 105);
      assert.equal(s.heroLayer.centre.warm?.name, word, `${word}: the forced kind is built ahead`);
      live.length = 0;
      s.layers.build(105, 'ground');
      s.step({ dt: 0 });
      assert.equal(s.heroLayer.centre.shown, word);
      assert.deepEqual(live, [], `${word}: nothing built cold on the switch frame`);
      s.layers.dispose();
    }
  } finally {
    quiet();
  }
});

await ok('a_twin_taken_before_its_compile_settled_and_left_is_disposed_once_after_the_compile', async () => {
  const log = [];
  host.FACTORIES.ribbon = fake('ribbon', log);
  try {
    const s = stack('webgl2', { seed: 5, centre: null });
    let release;
    const gate = new Promise((r) => { release = r; });
    s.gpu.compile = () => gate;
    s.layers.ctx.gpu = s.gpu;
    s.step({ dt: 0 });
    s.step({ live: true, events: [{ type: 'vj-centre-warm', name: 'ribbon' }] });
    take(s, 'ribbon');
    assert.equal(s.heroLayer.centre.active, 'ribbon');
    s.heroLayer.centre.swap('sphere');
    for (let i = 0; i < 8; i++) s.step({ live: true });
    const c = log[0].counts;
    assert.equal(c.disposed, 1, 'the module is disposed once, at once');
    assert.deepEqual([c.material, c.geometry, c.texture, c.freed], [0, 0, 0, 0], 'its resources wait for the compile');
    release();
    await gate;
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual([c.material, c.geometry, c.texture, c.freed], [1, 1, 1, 1], 'freed once the compile has settled');
    assert.equal(c.disposed, 1);
    s.layers.dispose();
  } finally {
    host.FACTORIES.ribbon = REAL.ribbon;
  }
});

// ------------------------------------------------------------------------------------------- the files
await ok('the_pure_module_has_no_dom_or_clock_and_the_host_holds_no_per_frame_literal_in_its_update', () => {
  const text = readFileSync(new URL(`${WEB}layers/centre.js`, import.meta.url), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const word of ['document', 'window', 'Math.random', 'Date.now', 'performance.now']) assert.ok(!text.includes(word), `centre.js names ${word}`);
  const src = readFileSync(new URL(`${WEB}layers/centre-host.js`, import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('    update(frame) {'), src.indexOf('    dispose() {'));
  assert.ok(!/\bnew\b|=> |\[\.\.\./.test(body.replace(/\/\/.*$/gm, '')), 'no `new`, closure or spread in update');
  for (const file of ['layers/centre.js', 'layers/centre-host.js']) {
    for (const [i, line] of readFileSync(new URL(`${WEB}${file}`, import.meta.url), 'utf8').split('\n').entries()) {
      assert.ok(line.length <= 120, `${file}:${i + 1} is ${line.length} columns`);
    }
  }
});

console.log(`voidgarden-centre: ${n} passed`);
