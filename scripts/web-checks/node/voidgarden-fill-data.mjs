/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the data world's fill (themes/voidgarden/worlds/fill/data.js, tsl/data.js, worlds/data.js's wiring): six
// surfaces, four set pieces and three lives, registered through the fill seam; the schedule never holds one surface for a
// visit; the pieces keep the camera's clearance; the real world runtime and the real kit prepare the fill ahead, a take adopts
// it without building, a dropped prepare frees only its own build, and a jump into and out of the world frees everything of it.
// Run: node voidgarden-fill-data.mjs [part of a case's name].
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const {
  CELL, CLEAR, BAR_Z, fillOf, pieceNames, pieceWord, placePieces, registerFill, surfaceAt, surfaceNames, surfaceWord, fillCell,
} = await import(`${WEB}worlds/fill.js`);
const dataFill = await import(`${WEB}worlds/fill/data.js`);
const {
  ROOM, PACKETS, CURSORS, boxQuads, panelsOf, roomQuads, windowQuads, bridgeQuads, towerQuads,
} = dataFill;
const { createFillKit } = await import(`${WEB}worlds/fill-kit.js`);
const { debugOf } = await import(`${WEB}debug.js`);
const { createWorldRuntime, moduleOf, createModules } = await import(`${WEB}worlds/index.js`);
const { createData, DATA_STYLES, STREAM } = await import(`${WEB}worlds/data.js`);
const tslData = await import(`${WEB}tsl/data.js`);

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
const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
const fill = fillOf('data');
const SURFACES = ['rain', 'ledger', 'static', 'ascii', 'hexdump', 'circuits'];
const PIECES = ['terminalroom', 'termwindow', 'textbridge', 'servertower'];

const withSearch = (search, fn) => {
  const was = globalThis.location;
  globalThis.location = { search };
  try { return fn(); } finally { globalThis.location = was; }
};

const withSearchLater = async (search, fn) => {
  const was = globalThis.location;
  globalThis.location = { search };
  try { return await fn(); } finally { globalThis.location = was; }
};

// ---------------------------------------------------------------- the registration

ok('the_data_fill_has_six_surfaces_four_pieces_and_three_lives_and_its_words_are_known', () => {
  assert.ok(fill, 'the data world registers a fill');
  assert.deepEqual(surfaceNames('data'), SURFACES, 'the surfaces, in the order of the schedule\'s indices');
  assert.ok(surfaceNames('data').length >= 4, 'at least four surfaces');
  assert.deepEqual(pieceNames('data'), PIECES);
  assert.equal(fill.life.length, 3);
  assert.deepEqual(fill.life.map((make) => make().name), ['packets', 'cursors', 'burst']);
  assert.equal(createModules().data.fill, fill, 'the module exposes the fill');
  assert.equal(moduleOf('data').fill, fill);
  for (const s of SURFACES) assert.deepEqual(surfaceWord(`data:${s}`), { world: 'data', surface: s }, `data:${s} is a word`);
  for (const p of PIECES) assert.equal(pieceWord(`piece:${p}`), p, `piece:${p} is a word`);
  assert.equal(surfaceWord('data:nope'), null);
  const d = debugOf(`?vg-debug=data:ascii,piece:servertower,world:data`);
  assert.deepEqual(d.surface, { world: 'data', surface: 'ascii' });
  assert.equal(d.piece, 'servertower');
  assert.deepEqual(d.unknown ?? [], [], 'no word of ours is listed as unknown');
  // the three streams the world always had are still its words; the old per-visit style names are the surfaces now
  assert.deepEqual(DATA_STYLES, ['rain', 'ledger', 'static']);
  assert.ok(DATA_STYLES.every((s) => SURFACES.includes(s)));
  for (const piece of Object.values(fill.pieces)) assert.equal(piece.extras, true, 'a phone has the surfaces only');
  const names = new Set();
  for (const p of PIECES) assert.ok(!names.has(p) && (names.add(p), true));
  assert.equal(STREAM.sizes.length, 3, 'the streams are the world\'s own constants, re-exported by the module');
});

// ---------------------------------------------------------------- the schedule

ok('a_visit_is_never_one_surface_and_every_surface_comes_up_over_seeds', () => {
  const seen = new Set();
  for (let seed = 0; seed < 200; seed++) {
    for (let block = 0; block < 12; block++) {
      const inBlock = new Set();
      for (let bar = 0; bar < 12; bar++) {
        const s = surfaceAt(seed, 'data', (block * 12 + bar + 0.5) * BAR_Z, 0, { a: 0, b: 0, mix: 0 });
        inBlock.add(s.a);
        seen.add(s.a);
      }
      assert.ok(inBlock.size >= 2, `seed ${seed} block ${block}: ${[...inBlock]}`);
      assert.ok(inBlock.size <= 6);
    }
  }
  assert.equal(seen.size, 6, 'every surface is reached');
  // the first run of a visit differs between seeds
  const first = new Set();
  for (let seed = 0; seed < 60; seed++) first.add(surfaceAt(seed, 'data', 10, 0).a);
  assert.ok(first.size >= 3, `the visit's first surface varies with the seed (${first.size})`);
});

// ---------------------------------------------------------------- the pieces

ok('pieces_keep_the_cameras_clearance_every_kind_comes_up_and_the_hall_and_bridge_have_room', () => {
  const kinds = new Map();
  const out = [];
  for (let seed = 1; seed <= 40; seed++) {
    for (const piece of placePieces(seed, 'data', -4000, 0, 0.8, out)) {
      kinds.set(piece.kind, (kinds.get(piece.kind) ?? 0) + 1);
      const spec = fill.pieces[piece.kind];
      assert.ok(piece.scale >= spec.size[0] && piece.scale <= spec.size[1], `${piece.kind} scale ${piece.scale}`);
      if (spec.place === 'around') {
        assert.equal(piece.x, 0, `${piece.kind} is on the line`);
        assert.equal(piece.y, 0);
      } else {
        const r = Math.hypot(piece.x, piece.y);
        assert.ok(r >= CLEAR + spec.radius * piece.scale - 1e-6, `${piece.kind} stands ${r.toFixed(1)} from the line, clear of ${CLEAR + spec.radius * piece.scale}`);
      }
    }
  }
  for (const p of PIECES) assert.ok((kinds.get(p) ?? 0) > 20, `${p} comes up (${kinds.get(p)})`);
  // a floor piece stands ON the land: the arc's height at its distance stays under what its base is sunk into the ground
  const sink = -Math.min(...towerQuads().flatMap(([c]) => [c[1], c[4], c[7], c[10]]));
  let lowest = Infinity;
  let left = 0;
  let right = 0;
  let highest = -Infinity;
  for (let seed = 1; seed <= 300; seed++) {
    for (const piece of placePieces(seed, 'data', -4000, 0, 0.8, out)) {
      if (piece.kind !== 'servertower') continue;
      assert.equal(fill.pieces.servertower.anchor, 'floor');
      assert.ok(Math.abs(piece.y) <= sink * piece.scale - 0.5, `a tower's y offset ${piece.y.toFixed(1)} is under its sink ${(sink * piece.scale).toFixed(1)}`);
      if (piece.x < 0) left++;
      else right++;
      lowest = Math.min(lowest, piece.y);
      highest = Math.max(highest, piece.y);
    }
  }
  assert.ok(left > 20 && right > 20, `the towers stand on both sides of the flight (${left} left, ${right} right)`);
  assert.ok(highest - lowest > 2, 'the arc is used (the towers do not all stand at one height)');
  // the hall's opening: half its width and its height at the smallest scale clear the camera's room, its ends are open
  const room = fill.pieces.terminalroom;
  assert.ok(ROOM.half * room.size[0] >= CLEAR + 2, `the hall's half width ${ROOM.half * room.size[0]} clears ${CLEAR}`);
  assert.ok(ROOM.height * room.size[0] >= 15, `the hall's ceiling at ${ROOM.height * room.size[0]} units`);
  assert.ok(ROOM.length * room.size[1] * 2 <= CELL * 1.2, 'the hall fits a cell about');
  for (const [, nrm] of roomQuads()) assert.ok(Math.abs(nrm[2]) < 1e-9, 'no wall across the flight: open at both ends');
  // the bridge's deck is above the flight's room, the aerial of a tower is a bit higher than the block
  const deck = Math.min(...bridgeQuads().flatMap(([c, nrm]) => (nrm[1] === -1 && c[1] > 0.5 ? [c[1]] : [])));
  assert.ok(deck * fill.pieces.textbridge.size[0] >= CLEAR + 4, `the bridge's deck underside at ${deck * fill.pieces.textbridge.size[0]} units`);
  assert.ok(Math.max(...towerQuads().flatMap(([c]) => [c[1], c[4], c[7], c[10]])) > 6);
  assert.deepEqual(new Set(Object.values(fill.pieces).map((p) => p.extras)), new Set([true]));
});

ok('the_panels_are_valid_buffers_with_unit_normals_and_in_range_indices', () => {
  for (const [name, quads] of [['room', roomQuads()], ['window', windowQuads()], ['bridge', bridgeQuads()], ['tower', towerQuads()], ['box', boxQuads(0, 1, 0, 1, 0, 1)]]) {
    const { position, normal, index } = panelsOf(quads);
    assert.equal(position.length, quads.length * 12, name);
    assert.equal(index.length, quads.length * 6);
    assert.ok(Math.max(...index) < position.length / 3, `${name}: indices in range`);
    for (let i = 0; i < normal.length; i += 3) assert.ok(Math.abs(Math.hypot(normal[i], normal[i + 1], normal[i + 2]) - 1) < 1e-6, `${name}: unit normal`);
    assert.ok(position.every(Number.isFinite));
  }
  // the box's six faces face outward: the normal points from the centre to the quad
  for (const [corners, nrm] of boxQuads(-1, 1, -1, 1, -1, 1)) {
    const cx = (corners[0] + corners[3] + corners[6] + corners[9]) / 4;
    const cy = (corners[1] + corners[4] + corners[7] + corners[10]) / 4;
    const cz = (corners[2] + corners[5] + corners[8] + corners[11]) / 4;
    assert.ok(cx * nrm[0] + cy * nrm[1] + cz * nrm[2] > 0.99);
  }
});

// ---------------------------------------------------------------- a fake renderer to run the real kit and runtime against

class Obj {
  constructor() { this.children = []; this.parent = null; this.name = ''; }
  add(o) { o.parent?.remove(o); o.parent = this; this.children.push(o); }
  remove(o) { this.children = this.children.filter((c) => c !== o); if (o.parent === this) o.parent = null; }
  traverse(f) { f(this); this.children.forEach((c) => c.traverse(f)); }
}
const stats = { made: { geometry: 0, material: 0, mesh: 0 }, freed: new Map() };
let serial = 0;
const track = (kind) => {
  const id = ++serial;
  stats.made[kind]++;
  return id;
};
const freed = (o, kind) => {
  assert.ok(!stats.freed.has(o), `${kind} freed twice`);
  stats.freed.set(o, kind);
};
const T = {
  AdditiveBlending: 2,
  DoubleSide: 2,
  Scene: class extends Obj {},
  Group: class extends Obj {},
  BufferAttribute: class { constructor(array, size) { this.array = array; this.size = size; } },
  BufferGeometry: class {
    constructor() { this.id = track('geometry'); this.attrs = {}; this.dispose = () => freed(this, 'geometry'); }
    setAttribute(k, v) { this.attrs[k] = v; }
    setIndex(v) { this.index = v; }
  },
  BoxGeometry: class { constructor() { this.id = track('geometry'); this.dispose = () => freed(this, 'geometry'); } },
  MeshBasicNodeMaterial: class { constructor() { this.id = track('material'); this.dispose = () => freed(this, 'material'); } },
  InstancedMesh: class extends Obj {
    constructor(geometry, material, max) {
      super();
      this.id = track('mesh');
      this.geometry = geometry;
      this.material = material;
      this.count = 0;
      this.instanceMatrix = { array: new Float32Array(max * 16), needsUpdate: false };
      this.dispose = () => freed(this, 'mesh');
    }
  },
  Mesh: class extends Obj { constructor(g, m) { super(); this.geometry = g; this.material = m; } },
};
const fake = () => new Proxy(function stand() {}, {
  get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : fake()),
  apply: () => fake(),
  construct: () => fake(),
  set: () => true,
});

/** A context the real runtime and kit run on: a world on show is `ground` (the module the runtime starts with). */
function makeWorld({ otherFill = null } = {}) {
  const gate = {};
  const pending = new Promise((resolve) => { gate.open = resolve; });
  const log = [];
  const scene = new T.Scene();
  scene.background = { clone: () => ({}) };
  const land = {
    applyWorld() {}, warmWorld() { return []; }, releaseWorld() {}, mirror: { height: () => 1 }, nodes: { lattice: fake() },
  };
  const chain = { applyWorld() {}, warmWorld() { return Promise.resolve(); }, releaseWorld() {} };
  const gpu = { compile: (sc) => { log.push(['compile', sc.children.map((c) => c.name)]); return pending; } };
  const terrain = {
    height: () => 2, flightX: (z) => Math.sin(z * 0.01) * 5, flightY: () => 0, riverX: () => 0,
  };
  const ctx = {
    T, S: fake(), u: fake(), lib: null, atlas: null, fill: null, terrain, land, chain, scene, gpu, camera: { aspect: 1.6 },
  };
  const modules = createModules();
  const other = {
    name: 'other', off: [], fill: otherFill, flight: () => null, build() {}, update() {}, dispose() {},
  };
  modules.other = other;
  const rt = createWorldRuntime(ctx, modules);
  return {
    ctx, rt, gate, log, scene, modules,
  };
}
const frame = ({
  z = -100, loud = 0.5, energy = 0.5, dt = 0.016, time = 1, events = null, wfx = true,
} = {}) => ({
  t: time, dt, cam: { x: Math.sin(z * 0.01) * 5, y: 8, z }, wfx, budget: { wfx },
  u: { time, light: 1, loud }, director: { groove: { energy }, sections: 0 }, events, vj: { level: 1 },
});
const reset = () => { stats.made.geometry = 0; stats.made.material = 0; stats.made.mesh = 0; stats.freed.clear(); };
const settle = () => new Promise((resolve) => { setImmediate(resolve); });
const counts = () => {
  const out = { geometry: 0, material: 0, mesh: 0 };
  for (const kind of stats.freed.values()) out[kind]++;
  return out;
};
const WORDS = '?vg-debug=data:rain,piece:terminalroom';

ok('the_world_builds_its_fill_when_picked_wires_the_schedule_and_frees_everything_when_left', () => withSearch(WORDS, () => {
  reset();
  const w = makeWorld();
  w.rt.select('data');
  w.rt.build(3);
  const live = w.ctx.fill.live;
  assert.ok(live, 'the kit has the data world\'s fill');
  assert.equal(live.meshes.length, 1, 'one instanced mesh for the one forced kind');
  assert.equal(live.root.children.length, 1 + 2, 'the kind and the packets and cursors (the burst life draws nothing)');
  assert.equal(w.scene.children.includes(live.root), true);
  assert.equal(typeof w.ctx.world.fillWire?.colour, 'function', 'the schedule is wired');
  assert.equal(typeof w.ctx.world.colour, 'function');
  for (let i = 0; i < 4; i++) w.rt.update(frame({ z: -100 - i * 40, time: 1 + i * 0.1 }));
  const packets = live.root.children.find((c) => c.name === 'data-packets');
  const cursors = live.root.children.find((c) => c.name === 'data-cursors');
  assert.ok(packets.count > 5 && packets.count <= PACKETS.count, `${packets.count} packets run`);
  assert.equal(cursors.count, CURSORS.count);
  assert.ok(live.meshes[0].count >= 1, 'the forced hall is placed');
  const made = { ...stats.made };
  w.rt.select('other');
  assert.equal(w.ctx.fill.live, null, 'the fill is gone');
  assert.equal(w.scene.children.length, 0, 'and its root is out of the scene');
  w.rt.build(3);
  assert.deepEqual(counts(), made, 'every geometry, material and mesh made was freed, once');
  assert.equal(w.ctx.fill.live, null);
  // into the world again, and out the other way (to the ground)
  reset();
  w.rt.select('data');
  w.rt.build(4);
  assert.ok(w.ctx.fill.live && w.scene.children.length === 1);
  w.rt.select('ground');
  w.rt.build(4);
  assert.deepEqual(counts(), stats.made, 'the second visit frees what it made too');
  assert.equal(w.scene.children.length, 0);
  w.rt.dispose();
}));

await okLater('a_take_adopts_the_fill_made_ahead_and_builds_nothing', () => withSearchLater(WORDS, async () => {
  reset();
  const w = makeWorld();
  w.rt.select('other');
  w.rt.build(3);
  const calls = [];
  const real = w.ctx.fill.prepare;
  let record = null;
  w.ctx.fill.prepare = (module, seed, f, stage) => { calls.push([module.name, seed, stage !== w.ctx]); record = real(module, seed, f, stage); return record; };
  w.rt.prepare('data', 9, frame({ loud: 0.05, energy: 0.05 }));
  assert.deepEqual(calls, [['data', 9, true]], 'the real record\'s prepare is called once, with a scratch stage');
  assert.ok(record && record.rec.shown, 'the fill is prepared');
  assert.equal(w.log.length, 1);
  assert.ok(w.log[0][1].includes('fill'), 'the compile sees the fill root');
  assert.equal(w.scene.children.length, 0, 'nothing of it in the live scene');
  const prepared = { ...stats.made };
  w.gate.open();
  await settle();
  w.rt.select('data');
  w.rt.build(9);
  assert.deepEqual(stats.made, prepared, 'builds at the take: 0');
  assert.equal(w.ctx.fill.live.root, record.root, 'the prepared root is the live one');
  assert.equal(w.scene.children.length, 1);
  for (let i = 0; i < 6; i++) w.rt.update(frame({ z: -100 }));
  assert.deepEqual(counts(), { geometry: 0, material: 0, mesh: 0 }, 'nothing freed at the take or within the lingering updates');
  assert.ok(w.ctx.fill.live.meshes[0].count >= 1, 'it draws');
  // an adopted fill draws what a fresh build draws
  const fresh = makeWorld();
  fresh.rt.select('data');
  fresh.rt.build(9);
  fresh.rt.update(frame({ z: -100 }));
  w.rt.update(frame({ z: -100 }));
  const mat = (kit) => kit.live.meshes.map((m) => [m.count, Array.from(m.instanceMatrix.array.subarray(0, m.count * 16))]);
  assert.deepEqual(mat(w.ctx.fill), mat(fresh.ctx.fill));
  const freshMade = { ...stats.made };
  w.rt.select('other');
  const gone = counts();
  assert.ok(gone.geometry >= 3 && gone.mesh >= 3, `leaving frees the adopted fill (${JSON.stringify(gone)} of ${JSON.stringify(freshMade)} made, the fresh world's still alive)`);
  assert.ok(gone.mesh <= freshMade.mesh - 3, 'and not the fresh world\'s');
  w.rt.dispose();
  fresh.rt.dispose();
}));

await okLater('a_fill_made_ahead_with_the_effects_off_builds_no_packets_or_cursors_and_warms_them_when_the_effects_come_on', () => withSearchLater(WORDS, async () => {
  reset();
  const w = makeWorld();
  w.rt.select('other');
  w.rt.build(3);
  const records = [];
  const real = w.ctx.fill.prepare;
  w.ctx.fill.prepare = (module, seed, f, stage) => { const r = real(module, seed, f, stage); records.push(r); return r; };
  const lifeNames = (r) => r.rec.lives.map((l) => l.name);
  // with the effects on, the three lives are built and both meshes are in the root the compile sees
  w.rt.prepare('data', 9, frame());
  assert.deepEqual(lifeNames(records[0]), ['packets', 'cursors', 'burst']);
  assert.ok(['data-packets', 'data-cursors'].every((n) => records[0].root.children.some((c) => c.name === n)));
  // with them off (a phone) the two that draw only with them are not built: the burst's uniform is
  w.rt.prepare('data', 10, frame({ wfx: false }));
  const off = records[1];
  assert.deepEqual(lifeNames(off), ['burst'], 'only the life that draws without the effects is built');
  assert.deepEqual(off.rec.late.map((l) => l.name), ['packets', 'cursors']);
  assert.ok(!off.root.children.some((c) => c.name === 'data-packets' || c.name === 'data-cursors'), 'their meshes are not in the fill the compile sees');
  w.gate.open();
  await settle();
  // taken and run with the effects off: they stay unbuilt
  w.rt.select('data');
  w.rt.build(10);
  const kept = w.ctx.fill.live;
  assert.equal(kept.root, off.root, 'the take adopts the prepared fill');
  for (let i = 0; i < 8; i++) w.rt.update(frame({ wfx: false, z: -100 - 10 * i }));
  assert.ok(!kept.root.children.some((c) => c.name === 'data-packets' || c.name === 'data-cursors'), 'with the effects off they stay unbuilt');
  w.rt.dispose();
  // taken with the effects on: built after the lingering frames, compiled on a scratch scene, then drawn
  const on = makeWorld();
  on.rt.select('other');
  on.rt.build(3);
  const real2 = on.ctx.fill.prepare;
  let rec2 = null;
  on.ctx.fill.prepare = (module, seed, f, stage) => { rec2 = real2(module, seed, f, stage); return rec2; };
  on.rt.prepare('data', 10, frame({ wfx: false }));
  on.gate.open();
  await settle();
  on.rt.select('data');
  on.rt.build(10);
  const live = on.ctx.fill.live;
  assert.equal(live.root, rec2.root);
  for (let i = 0; i < 5; i++) on.rt.update(frame({ z: -100 - 30 * i }));
  assert.ok(!live.root.children.some((c) => c.name === 'data-packets'), 'not in the drawn fill while it compiles');
  await settle();
  const pk = live.root.children.find((c) => c.name === 'data-packets');
  const cu = live.root.children.find((c) => c.name === 'data-cursors');
  assert.ok(pk && cu, 'both meshes are in the fill once the effects are on');
  on.rt.update(frame({ z: -430 }));
  assert.ok(pk.count > 0 && cu.count > 0, 'and they draw');
  assert.deepEqual(lifeNames({ rec: live }), ['burst', 'packets', 'cursors'], 'the late lives joined the others');
  on.rt.dispose();
}));

await okLater('a_dropped_prepare_frees_only_its_own_build_by_owner_and_never_the_live_one', () => withSearchLater(WORDS, async () => {
  reset();
  // `other` has a one-piece fill of its own, so a live build and a dropped prepare each hold resources
  const testFill = registerFill('other', {
    surfaces: {},
    pieces: {
      terminalroom: {
        geometry: (t) => new t.BoxGeometry(1, 1, 1), material: () => new T.MeshBasicNodeMaterial(), weight: 1, radius: 1, size: [2, 3], reach: [10, 20], arc: [0, 1],
      },
    },
    life: [],
  });
  const a = makeWorld({ otherFill: testFill });
  const b = makeWorld();
  a.rt.select('other');
  a.rt.build(5);
  const liveNow = a.ctx.fill.live;
  assert.ok(liveNow && liveNow.root.children.length >= 1, 'the live world has a fill build of its own');
  const aliveMade = { ...stats.made };
  assert.ok(aliveMade.mesh >= 1, 'which holds resources');
  a.rt.prepare('data', 6, frame({ z: -100 }));
  const dropped = { ...stats.made };
  assert.ok(dropped.mesh > aliveMade.mesh, 'the prepare holds its own');
  a.rt.prepare(null);
  assert.deepEqual(counts(), { geometry: 0, material: 0, mesh: 0 }, 'nothing is freed at the drop: the compile in flight still reads it');
  a.gate.open();
  await settle();
  const own = counts();
  assert.deepEqual(own, {
    geometry: dropped.geometry - aliveMade.geometry, material: dropped.material - aliveMade.material, mesh: dropped.mesh - aliveMade.mesh,
  }, 'then exactly the dropped build\'s resources, once');
  assert.equal(a.ctx.fill.live, liveNow);
  for (const mesh of liveNow.root.children) {
    assert.ok(!stats.freed.has(mesh) && !stats.freed.has(mesh.geometry) && !stats.freed.has(mesh.material), 'the live build\'s are all alive');
  }
  // a live data visit is untouched by a dropped prepare of the next world
  reset();
  b.rt.select('data');
  b.rt.build(5);
  const live = b.ctx.fill.live;
  const liveMade = { ...stats.made };
  b.rt.prepare('other', 6, frame({ z: -100 }));
  b.rt.prepare(null);
  b.gate.open();
  await settle();
  assert.deepEqual(counts(), { geometry: 0, material: 0, mesh: 0 }, 'the live build keeps everything while a prepare of another world is dropped');
  assert.equal(b.ctx.fill.live, live);
  assert.equal(b.scene.children.includes(live.root), true);
  b.rt.update(frame({ z: -300 }));
  assert.deepEqual(stats.made, liveMade, 'and a frame builds nothing');
  a.rt.dispose();
  b.rt.dispose();
}));

await okLater('a_world_made_ahead_then_left_for_another_is_freed_without_touching_the_world_on_show', () => withSearchLater(WORDS, async () => {
  reset();
  const w = makeWorld();
  w.rt.select('data');
  w.rt.build(2);
  const live = w.ctx.fill.live;
  const before = { ...stats.made };
  // the data world is on show: preparing it again does nothing (it is the world on show), the ground has no fill
  w.rt.prepare('data', 3, frame());
  w.rt.prepare('ground', 4, frame());
  assert.deepEqual(stats.made, before, 'no second build of the world on show');
  w.rt.prepare(null);
  w.gate.open();
  await settle();
  assert.equal(w.ctx.fill.live, live);
  assert.deepEqual(counts(), { geometry: 0, material: 0, mesh: 0 });
  w.rt.dispose();
}));

// ---------------------------------------------------------------- the lives

ok('the_lives_follow_the_camera_the_density_the_snares_and_the_beats_and_hold_still_at_still', () => withSearch('?vg-debug=data:rain', () => {
  const w = makeWorld();
  w.rt.select('data');
  w.rt.build(7);
  const live = w.ctx.fill.live;
  const packets = live.root.children.find((c) => c.name === 'data-packets');
  const cursors = live.root.children.find((c) => c.name === 'data-cursors');
  const at = (mesh, i) => Array.from(mesh.instanceMatrix.array.subarray(i * 16 + 12, i * 16 + 15));
  w.rt.update(frame({ z: -100, time: 1, dt: 0 }));
  const quiet = packets.count;
  const first = at(packets, 0);
  // the camera's depth moves them (they run in the camera's frame ahead)
  w.rt.update(frame({ z: -400, time: 1, dt: 0 }));
  assert.ok(at(packets, 0)[2] < first[2] - 200, 'a packet runs ahead of the camera wherever it is');
  // the music's density sets how many run
  const loud = makeWorld();
  loud.rt.select('data');
  loud.rt.build(7);
  loud.rt.update(frame({ z: -100, loud: 1, energy: 1, dt: 0 }));
  const calm = makeWorld();
  calm.rt.select('data');
  calm.rt.build(7);
  calm.rt.update(frame({ z: -100, loud: 0, energy: 0, dt: 0 }));
  const lp = loud.ctx.fill.live.root.children.find((c) => c.name === 'data-packets').count;
  const cp = calm.ctx.fill.live.root.children.find((c) => c.name === 'data-packets').count;
  assert.ok(lp > cp, `more packets in dense music (${lp}) than in calm (${cp})`);
  assert.equal(quiet, packets.count > 0 ? quiet : -1);
  // a snare event surges the packets: they run faster over the same seconds
  const run = (events) => {
    const x = makeWorld();
    x.rt.select('data');
    x.rt.build(7);
    x.rt.update(frame({ z: -100, time: 1, dt: 0 }));
    x.rt.update(frame({ z: -100, time: 1.1, dt: 0.1, events }));
    for (let i = 2; i < 12; i++) x.rt.update(frame({ z: -100, time: 1 + i * 0.1, dt: 0.1 }));
    return at(x.ctx.fill.live.root.children.find((c) => c.name === 'data-packets'), 0)[2];
  };
  assert.notEqual(run([{ type: 'snare', amp: 1 }]), run(null), 'a snare surges the packets');
  // a beat event lights three cursors, which fall away
  const lit = () => { let k = 0; for (let i = 0; i < cursors.count; i++) if (cursors.instanceMatrix.array[i * 16] > 0) k++; return k; };
  w.rt.update(frame({ z: -100, time: 2, dt: 0.1 }));
  const before = lit();
  w.rt.update(frame({ z: -100, time: 2.1, dt: 0.1, events: [{ type: 'beat', beat: 1, bpm: 120 }] }));
  assert.equal(lit(), CURSORS.perBeat, 'a beat lights its cursors');
  for (let i = 0; i < 25; i++) w.rt.update(frame({ z: -100, time: 2.2 + i * 0.1, dt: 0.1 }));
  assert.equal(lit(), 0, `they fall away (${before} before the beat)`);
  // Still holds them half lit, no beat lights anything, and nothing runs
  const still = makeWorld();
  still.rt.select('data');
  still.rt.build(7);
  const f = (time, events) => ({ ...frame({ z: -100, time, dt: 0.1, events }), vj: { level: 0 }, u: { time, light: 0, loud: 0.5 } });
  still.rt.update(f(1, null));
  const p1 = at(still.ctx.fill.live.root.children.find((c) => c.name === 'data-packets'), 0);
  still.rt.update(f(2, [{ type: 'beat', beat: 1 }, { type: 'snare' }]));
  still.rt.update(f(3, null));
  assert.deepEqual(at(still.ctx.fill.live.root.children.find((c) => c.name === 'data-packets'), 0), p1, 'Still holds the packets');
  const sc = still.ctx.fill.live.root.children.find((c) => c.name === 'data-cursors');
  assert.equal(sc.count, CURSORS.count);
  for (let i = 0; i < sc.count; i++) assert.ok(sc.instanceMatrix.array[i * 16] > 0, 'every cursor half lit and steady');
  // without the world's effects (a phone) the lives draw nothing
  const phone = makeWorld();
  phone.rt.select('data');
  phone.rt.build(7);
  phone.rt.update(frame({ wfx: false }));
  const pk = phone.ctx.fill.live.root.children.find((c) => c.name === 'data-packets');
  const cu = phone.ctx.fill.live.root.children.find((c) => c.name === 'data-cursors');
  assert.deepEqual([pk.count, cu.count], [0, 0]);
  assert.ok(phone.ctx.fill.live.meshes.every((m) => m.count === 0), 'and the pieces are extras: none either');
  for (const x of [w, loud, calm, still, phone]) x.rt.dispose();
}));

// ---------------------------------------------------------------- the surfaces and materials

// nothing forced: the real kit swaps and warms the real data module's pairs over a long flight
await okLater('an_unforced_flight_swaps_the_land_to_the_pair_it_warmed_and_keys_its_hooks_by_pair', () => withSearchLater('', async () => {
  const w = makeWorld();
  w.gate.open();
  const warmed = new Set();
  const realWarm = w.ctx.land.warmWorld;
  w.ctx.land.warmWorld = (hooks, ...rest) => { warmed.add(hooks.colour); return realWarm(hooks, ...rest); };
  const keys = [];
  const realFor = w.ctx.fill.hookFor;
  w.ctx.fill.hookFor = (key, make) => { keys.push(key); return realFor(key, make); };
  w.rt.select('data');
  w.rt.build(3);
  const seen = [w.ctx.world.colour];
  let swapsOntoWarmed = 0;
  let z = -100;
  for (let i = 0; i < 1500; i++) {
    z -= 6;
    w.rt.update(frame({ z, time: 1 + i * 0.016 }));
    await settle();
    const now = w.ctx.world.colour;
    if (now !== seen[seen.length - 1]) {
      assert.ok(warmed.has(now), `swap ${seen.length}: the land takes the hook it was warmed with`);
      swapsOntoWarmed++;
      seen.push(now);
    }
  }
  assert.ok(seen.length >= 3, `the flight crosses two boundaries at least (${seen.length - 1} swaps)`);
  assert.ok(swapsOntoWarmed >= 2);
  assert.ok(keys.length >= 2 && keys.every((k) => /^data:\d+:\d+$/.test(k)), `the hooks are keyed by pair (${keys.slice(0, 3)})`);
  w.rt.dispose();
}));

ok('every_surface_and_material_builds_its_graph_without_a_script_error', () => {
  const ctx = {
    T, S: fake(), u: fake(), lib: { finish: fake() }, atlas: {},
  };
  const uvw = {
    U: { cell: fake(), flow: fake() }, p: fake(), zc: fake(), dist: fake(), y: fake(), land: fake(), cols: { a: fake(), b: fake(), c: fake() },
  };
  for (const [name, surface] of Object.entries(fill.surfaces)) {
    assert.doesNotThrow(() => surface(ctx, uvw), name);
  }
  for (const [name, piece] of Object.entries(fill.pieces)) {
    assert.doesNotThrow(() => piece.material(ctx), name);
    assert.doesNotThrow(() => piece.geometry(T), name);
  }
  assert.ok(tslData.RAMP.every((i) => i >= 0), 'every character of the ramp is in the atlas');
  assert.ok(tslData.RAMP.length >= 6);
  // the burst uniform is one for the page's uniforms (the stage and the live context share it)
  const a = tslData.burstOf(ctx);
  assert.equal(tslData.burstOf({ ...ctx }), a);
});

// ---------------------------------------------------------------- purity and cost

ok('the_data_fill_is_pure_and_a_life_step_allocates_nothing', () => {
  for (const f of ['worlds/fill/data.js', 'tsl/data.js', 'worlds/data.js']) {
    assert.doesNotMatch(stripComments(read(f)), /Math\.random|Date\.now|performance\.now|new Date/, `${f} is pure`);
  }
  const text = read('worlds/fill/data.js');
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
    return text.slice(start, i + 1).replace(/\/\/.*$/gm, '');
  };
  let from = 0;
  const heads = [];
  for (let k = 0; k < 3; k++) {
    const at = text.indexOf('    update(ctx, frame) {', from);
    assert.ok(at >= 0, `life ${k} has an update`);
    heads.push(at);
    from = at + 10;
  }
  for (const at of heads) {
    const body = bodyOf('    update(ctx, frame) {', at - 1);
    assert.doesNotMatch(body, /\bnew\b|\bfor\s*\(\s*(?:const|let)\s+\w+\s+of\b|=>|function\b|[=(,]\s*[[{]|return\s*[[{]|\.slice\(|\.map\(|\.filter\(|\.concat\(|\[\.\.\.|\.keys\(|\.entries\(|`/, 'a life update allocates');
  }
  // one instanced draw per kind: the lives are one mesh each
  assert.equal((text.match(/new T\.InstancedMesh/g) ?? []).length, 2);
});

ok('the_new_files_are_served', () => {
  const rs = readFileSync(new URL('../../../bins/svolderd/src/web/themes.rs', import.meta.url), 'utf8');
  for (const f of ['worlds/fill/data.js', 'tsl/data.js']) assert.ok(rs.includes(`"${f}"`), `${f} is listed`);
  assert.ok(registerFill && createFillKit && fillCell, 'the seam is as the kit left it');
});

console.log(`${n} ok`);
