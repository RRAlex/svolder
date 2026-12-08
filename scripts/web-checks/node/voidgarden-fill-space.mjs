/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the space world's fill (themes/voidgarden/worlds/fill/space.js, tsl/space.js, the dome's moods in
// worlds/space.js): four nebula moods as surfaces, four set pieces and two lives, on the real worlds/index.js record, the
// real kit and the real three/TSL namespaces (no GPU). Each case names what it guards; the ones on the record fail on a tree
// where the space module has no `fill`.
// Run: node voidgarden-fill-space.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allocations } from './fixtures/alloc-scan.mjs';
import { evaluate } from './fixtures/node-eval.mjs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const T = await import(`${WEB}vendor/three.webgpu.js`);
const S = await import(`${WEB}vendor/three.tsl.js`);
const { createLib } = await import(`${WEB}tsl/lib.js`);
const { shading } = await import(`${WEB}layers/sky.js`);
const FILL = await import(`${WEB}worlds/fill.js`);
const { MODULES, createWorldRuntime } = await import(`${WEB}worlds/index.js`);
const SPACE = await import(`${WEB}worlds/fill/space.js`);
const {
  MOODS, FADE, PART, partBelt, partRing, beltMaterial, ringMaterial,
} = await import(`${WEB}tsl/space.js`);
const { createRig } = await import(`${WEB}motion.js`);
const { WINDOW } = await import(`${WEB}worlds/fill-kit.js`);
const { MOOD_EASE } = await import(`${WEB}worlds/space.js`);

const {
  BAR_Z, CELL, CLEAR, fillOf, pieceNames, pieceWord, placePieces, surfaceAt, surfaceNames, surfaceWord,
} = FILL;
const src = (f) => readFileSync(new URL(`${WEB}${f}`, import.meta.url), 'utf8');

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

const spec = fillOf('space');

// ---------------------------------------------------------------- a context of the real namespaces

let gate = null;
const search = (words) => { globalThis.location = { search: words ? `?theme=paper&vg-debug=${words}` : '' }; };
const disposed = new Set();
const realGeometry = T.BufferGeometry.prototype.dispose;
T.BufferGeometry.prototype.dispose = function dispose() { disposed.add(this); realGeometry.call(this); };

function context() {
  const lib = createLib(T, S, 'webgl2');
  const u = lib.uniformBlock();
  const ctx = {
    T, S, gpu: {}, caps: { tier: 'webgl2', floatTargets: true }, lib, u, scene: new T.Scene(), camera: {},
    world: { kind: 'x', vertex: (x) => x, colour: (x) => x, post: (x) => x },
  };
  shading(ctx);
  const pending = new Promise((resolve) => { gate = resolve; });
  ctx.gpu = { compile: () => pending };
  ctx.land = {
    nodes: { height: () => (x, z) => x.mul(0.1).sin().mul(z.mul(0.1).cos()).mul(8) },
    sync() {}, applyWorld() {}, warmWorld: () => [], releaseWorld() {},
  };
  ctx.chain = { applyWorld() {}, warmWorld: () => Promise.resolve(), releaseWorld() {} };
  return ctx;
}
const frame = ({
  z = 0, dt = 1 / 30, events = [], section = 'build', level = 1, wfx = true, loud = 0.5, sections = 0,
} = {}) => ({
  cam: {
    x: 0, y: 12, z, lookX: 0, lookY: 6, lookZ: z - 34, roll: 0, fov: 55, aspect: 1.6,
  },
  u: { time: -z / 30, loud, bass: 0.3, mid: 0.2, high: 0.2, light: 1 },
  events, section, wfx, budget: { wfx }, dt, vj: { level }, director: { groove: { energy: 0.5 }, sections },
});
const settle = () => new Promise((resolve) => { setImmediate(resolve); });
const runtimeOf = () => {
  const ctx = context();
  const rt = createWorldRuntime(ctx);
  rt.select('ground');
  rt.build(1);
  return { ctx, rt };
};
const live = (ctx) => ctx.fill.live;
const meshOf = (ctx, name) => live(ctx).root.children.find((c) => c.name === name);

// ---------------------------------------------------------------- the record and the schedule

ok('the_space_module_carries_the_registered_fill_with_four_moods_and_its_words_parse', () => {
  assert.equal(MODULES.space.fill, spec, 'the module exposes the registered fill');
  assert.ok(spec, 'registered');
  assert.deepEqual([...surfaceNames('space')], [...MOODS]);
  assert.ok(surfaceNames('space').length >= 4, 'at least four surfaces (the moods count)');
  assert.deepEqual([...pieceNames('space')].sort(), ['belt', 'planet', 'ringplane', 'station']);
  for (const m of MOODS) assert.deepEqual(surfaceWord(`space:${m}`), { world: 'space', surface: m });
  for (const p of pieceNames('space')) assert.equal(pieceWord(`piece:${p}`), p);
  assert.equal(surfaceWord('space:nope'), null);
  assert.deepEqual(spec.life.map((f) => f().name), ['comets', 'hyperspace']);
});

ok('a_visit_is_never_one_mood_and_every_mood_is_reached', () => {
  const seen = new Set();
  for (let seed = 0; seed < 300; seed++) {
    for (let block = 0; block < 12; block++) {
      const inBlock = new Set();
      for (let bar = 0; bar < 12; bar++) {
        const r = surfaceAt(seed, 'space', (block * 12 + bar + 0.5) * BAR_Z, 0, { a: 0, b: 0, mix: 0 });
        inBlock.add(r.a);
        seen.add(r.a);
      }
      assert.ok(inBlock.size >= 2, `seed ${seed} block ${block}: ${[...inBlock]}`);
    }
  }
  assert.equal(seen.size, MOODS.length);
});

// ---------------------------------------------------------------- the pieces

ok('pieces_keep_clearance_stay_in_their_cell_and_every_kind_comes_up', () => {
  const kinds = new Map();
  const out = [];
  for (let seed = 0; seed < 60; seed++) {
    placePieces(seed, 'space', -CELL * 40, CELL * 20, 0.7, out);
    for (const p of out) {
      kinds.set(p.kind, (kinds.get(p.kind) ?? 0) + 1);
      const k = spec.pieces[p.kind];
      const cell = Math.floor(p.z / CELL);
      assert.ok(p.z >= cell * CELL && p.z < (cell + 1) * CELL, 'inside its cell');
      if (k.place === 'around') {
        assert.ok(p.x === 0 && p.y === 0, `${p.kind} is on the line`);
      } else {
        assert.ok(Math.hypot(p.x, p.y) >= CLEAR + k.radius * p.scale - 1e-6, `${p.kind} keeps off the flight line`);
      }
      assert.ok(p.scale >= k.size[0] && p.scale <= k.size[1], 'its size range');
      if (p.kind === 'ringplane') assert.ok(p.y < -CLEAR, `the ring plane lies below the flight (y ${p.y})`);
    }
  }
  assert.deepEqual([...kinds.keys()].sort(), ['belt', 'planet', 'ringplane', 'station']);
  const planets = kinds.get('planet');
  assert.ok(planets > kinds.get('ringplane'), 'the ring plane is the rarest');
});

ok('each_piece_geometry_is_finite_has_a_part_and_differs_from_the_others_and_is_the_same_twice', () => {
  const sig = new Map();
  for (const name of pieceNames('space')) {
    const g = spec.pieces[name].geometry(T);
    const p = g.getAttribute('position').array;
    assert.ok(p.length > 0 && p.length % 9 === 0, `${name}: whole triangles`);
    assert.ok(p.every(Number.isFinite), `${name}: finite`);
    assert.equal(g.getAttribute('normal').array.length, p.length);
    assert.equal(g.getAttribute('part').array.length * 3, p.length);
    assert.ok(g.getAttribute('normal').array.every(Number.isFinite), `${name}: normals finite`);
    const again = spec.pieces[name].geometry(T).getAttribute('position').array;
    assert.deepEqual([...again], [...p], `${name}: the same shape twice`);
    sig.set(name, `${p.length}:${p[3]}:${p[p.length - 2]}`);
  }
  assert.equal(new Set(sig.values()).size, sig.size, 'four different shapes');
});

ok('a_placed_belt_is_never_turned_and_keeps_the_flight_line_clear', () => {
  assert.equal(spec.pieces.belt.spin, false, 'the belt does not spin');
  const belt = spec.pieces.belt.geometry(T).getAttribute('position').array;
  let seen = 0;
  for (let seed = 1; seed <= 12; seed++) {
    for (const p of placePieces(seed, 'space', -3000, 3000, 1)) {
      if (p.kind !== 'belt') continue;
      seen++;
      // the kit's matrix turns the piece about the vertical by rot, then scales it
      const c = Math.cos(p.rot);
      const sn = Math.sin(p.rot);
      let least = Infinity;
      for (let i = 0; i < belt.length; i += 3) {
        const x = (belt[i] * c + belt[i + 2] * sn) * p.scale;
        const y = belt[i + 1] * p.scale;
        least = Math.min(least, Math.hypot(x, y));
      }
      assert.ok(least >= CLEAR, `a placed belt keeps ${CLEAR} units off the line: ${least.toFixed(2)} (rot ${p.rot})`);
    }
  }
  assert.ok(seen >= 5, `belts were placed: ${seen}`);
});

// a belt vertex's rock: its vertices come 144 to a rock, each carrying the rock's centre and reach (`rock`, vec4)
const ROCK_VERTS = 144;

ok('the_real_camera_rig_flies_every_belt_and_ring_plane_it_meets_clear_of_them', () => {
  const material = (make) => make(context());
  assert.ok(material(beltMaterial).positionNode, 'the belt parts round the camera in its vertex stage');
  assert.ok(material(ringMaterial).positionNode, 'and so does the ring plane');
  assert.ok(PART.clear >= CLEAR, 'the gap is at least the clearance');
  const geo = spec.pieces.belt.geometry(T);
  const belt = geo.getAttribute('position').array;
  const rocks = geo.getAttribute('rock').array;
  assert.equal(belt.length / 3 % ROCK_VERTS, 0, 'a belt is whole rocks');
  const ring = spec.pieces.ringplane.geometry(T).getAttribute('position').array;
  const sections = ['intro', 'build', 'drop', 'break', 'build', 'drop', 'outro'];
  const out = [0, 0];
  const run = (seed, motion) => {
    search('');
    const { ctx, rt } = runtimeOf();
    ctx.terrain = { riverX: (z) => 6 * Math.sin(z * 0.004 + seed) + 3 * Math.sin(z * 0.013 + 1), height: () => 0, roamY: 0 };
    rt.select('space');
    rt.build(seed);
    const rig = createRig({ seed });
    const beltMesh = live(ctx).meshes[live(ctx).names.indexOf('belt')];
    const ringMesh = live(ctx).meshes[live(ctx).names.indexOf('ringplane')];
    const stat = {
      belts: new Set(), rings: new Set(), rawBelt: Infinity, belt: Infinity, rawRing: Infinity, ring: Infinity, rocks: 0, moved: 0, shape: 0, still: 0,
    };
    for (let i = 0; i < 6600; i++) {
      const section = sections[Math.floor(i / 950) % sections.length];
      rig.step(1 / 30, {
        motion, features: { loud: 0.4 }, cues: {}, aspect: 1.6, terrain: ctx.terrain, events: [],
        director: { section, groove: { energy: section === 'drop' ? 0.9 : 0.3, bar: 0, kick: 0 }, beat: i / 15 },
      });
      const cam = rig.cam;
      rt.update({ ...frame({ dt: 1 / 30, section }), cam });
      for (const [mesh, geometry, key, near] of [[beltMesh, belt, 'belts', 75], [ringMesh, ring, 'rings', 135]]) {
        const m = mesh.instanceMatrix.array;
        for (let k = 0; k < mesh.count; k++) {
          const j = k * 16;
          if (Math.abs(m[j + 14] - cam.z) > near) continue;
          stat[key].add(m[j + 14].toFixed(1));
          const at = (v, o) => {
            const x = geometry[v]; const y = geometry[v + 1]; const z = geometry[v + 2];
            o[0] = m[j] * x + m[j + 4] * y + m[j + 8] * z + m[j + 12];
            o[1] = m[j + 1] * x + m[j + 5] * y + m[j + 9] * z + m[j + 13];
            o[2] = m[j + 2] * x + m[j + 6] * y + m[j + 10] * z + m[j + 14];
            return o;
          };
          if (key === 'belts') {
            const scale = Math.hypot(m[j], m[j + 1], m[j + 2]);
            const a = [0, 0, 0]; const b = [0, 0, 0]; const c = [0, 0, 0]; const first = [0, 0, 0]; const firstRaw = [0, 0, 0];
            for (let r = 0; r < belt.length / 3; r += ROCK_VERTS) {
              // the rock's centre through the instance's matrix, and its reach at the instance's scale
              const q = r * 4;
              const cx = rocks[q]; const cy = rocks[q + 1]; const cz = rocks[q + 2];
              c[0] = m[j] * cx + m[j + 4] * cy + m[j + 8] * cz + m[j + 12];
              c[1] = m[j + 1] * cx + m[j + 5] * cy + m[j + 9] * cz + m[j + 13];
              c[2] = m[j + 2] * cx + m[j + 6] * cy + m[j + 10] * cz + m[j + 14];
              const reach = rocks[q + 3] * scale;
              stat.rocks++;
              let nearest = Infinity;
              let movedBy = 0;
              for (let v = 0; v < ROCK_VERTS; v++) {
                at((r + v) * 3, a);
                nearest = Math.min(nearest, Math.hypot(a[0] - cam.x, a[1] - cam.y));
                stat.rawBelt = Math.min(stat.rawBelt, Math.hypot(a[0] - cam.x, a[1] - cam.y, a[2] - cam.z));
                partBelt(a[0], a[1], a[2], c[0], c[1], c[2], reach, cam.x, cam.y, cam.z, out);
                stat.belt = Math.min(stat.belt, Math.hypot(out[0] - cam.x, out[1] - cam.y, a[2] - cam.z));
                if (v === 0) {
                  first[0] = out[0]; first[1] = out[1]; first[2] = a[2];
                  firstRaw[0] = a[0]; firstRaw[1] = a[1]; firstRaw[2] = a[2];
                  movedBy = Math.hypot(out[0] - a[0], out[1] - a[1]);
                } else {
                  // the rock keeps its shape: its vertex's distance to the rock's first vertex is what it was
                  const was = Math.hypot(a[0] - firstRaw[0], a[1] - firstRaw[1], a[2] - firstRaw[2]);
                  const now = Math.hypot(out[0] - first[0], out[1] - first[1], a[2] - first[2]);
                  stat.shape = Math.max(stat.shape, Math.abs(now - was));
                }
              }
              if (movedBy > 0.5) stat.moved++;
              // a rock whose near side (across the flight) is well clear is where it was (the corner is rounded, not cut)
              if (nearest >= PART.clear + 3 * PART.knee) stat.still = Math.max(stat.still, movedBy);
            }
          } else {
            const o = [0, 0, 0];
            for (let v = 0; v < geometry.length; v += 3) {
              at(v, o);
              stat.rawRing = Math.min(stat.rawRing, Math.hypot(o[0] - cam.x, o[1] - cam.y, o[2] - cam.z));
              stat.ring = Math.min(stat.ring, Math.hypot(o[0] - cam.x, partRing(o[1], o[2], cam.y, cam.z) - cam.y, o[2] - cam.z));
            }
          }
        }
      }
    }
    return stat;
  };
  let belts = 0;
  let rings = 0;
  let moved = 0;
  let raw = Infinity;
  for (const [seed, motion] of [[3, 'full'], [11, 'full'], [27, 'full'], [3, 'calm']]) {
    const st = run(seed, motion);
    belts += st.belts.size;
    rings += st.rings.size;
    moved += st.moved;
    raw = Math.min(raw, st.rawBelt, st.rawRing);
    assert.ok(st.belt >= CLEAR, `seed ${seed} ${motion}: a belt rock comes within ${st.belt.toFixed(1)} of the camera (needs ${CLEAR})`);
    assert.ok(st.ring >= CLEAR, `seed ${seed} ${motion}: a ring plane vertex comes within ${st.ring.toFixed(1)} of the camera (needs ${CLEAR})`);
    assert.ok(st.shape < 1e-4, `seed ${seed} ${motion}: a parted rock keeps its shape (a vertex distance changed by ${st.shape})`);
    assert.ok(st.still < 0.3, `seed ${seed} ${motion}: a rock already ${PART.clear + 3 * PART.knee} clear moved ${st.still.toFixed(2)}`);
  }
  assert.ok(belts >= 10 && rings >= 6, `belts and ring planes were met: ${belts}, ${rings}`);
  assert.ok(moved >= 10, `rocks were parted: ${moved}`);
  assert.ok(raw < CLEAR, `without the parting the camera would pass within ${raw.toFixed(1)} (so the case can fail)`);
});

ok('the_shaders_compute_what_their_twins_compute', () => {
  // the material's vertex node, read on numbers, against partBelt / partRing: turning the parting off (or changing a step)
  // in either shader alone fails here
  const instance = (rot, s, tx, ty, tz) => {
    const c = Math.cos(rot) * s; const sn = Math.sin(rot) * s;
    return [c, 0, -sn, 0, 0, s, 0, 0, sn, 0, c, 0, tx, ty, tz, 1];
  };
  const lcg = (() => { let x = 12345; return () => { x = (x * 1664525 + 1013904223) % 4294967296; return x / 4294967296; }; })();
  const geo = spec.pieces.belt.geometry(T);
  const belt = geo.getAttribute('position').array;
  const rocks = geo.getAttribute('rock').array;
  const ctx = context();
  const beltNode = beltMaterial(ctx).positionNode;
  const ringNode = ringMaterial(ctx).positionNode;
  const S_ = ctx.S;
  const out = [0, 0];
  let moved = 0;
  for (let n = 0; n < 300; n++) {
    const cam = [(lcg() - 0.5) * 24, 6 + lcg() * 14, lcg() * 400];
    const m = instance(lcg() * 6.28, 1 + lcg() * 0.5, (lcg() - 0.5) * 30, 10 + lcg() * 8, cam[2] + (lcg() - 0.5) * 220);
    const v = Math.floor(lcg() * (belt.length / 3));
    const local = [belt[v * 3], belt[v * 3 + 1], belt[v * 3 + 2]];
    const world = [0, 1, 2].map((i) => m[i] * local[0] + m[4 + i] * local[1] + m[8 + i] * local[2] + m[12 + i]);
    const q = rocks.slice(v * 4, v * 4 + 4);
    const centre = [0, 1, 2].map((i) => m[i] * q[0] + m[4 + i] * q[1] + m[8 + i] * q[2] + m[12 + i]);
    const leaves = (node) => {
      if (node === S_.cameraPosition) return cam;
      if (node.constructor.name === 'ReferenceAttributeNode') return m;
      // positionLocal is the instance's place; the shape's own coordinates (positionGeometry) are the raw vertex
      if (node.constructor.name === 'VaryingNode' && node.name === 'positionLocal') return world;
      if (node.constructor.name === 'AttributeNode') {
        if (node._attributeName === 'rock') return q;
        if (node._attributeName === 'position') return local;
        throw new Error(`no value for the attribute ${node._attributeName}`);
      }
      return undefined;
    };
    const got = evaluate(beltNode, leaves);
    partBelt(world[0], world[1], world[2], centre[0], centre[1], centre[2], q[3] * Math.hypot(m[0], m[1], m[2]), cam[0], cam[1], cam[2], out);
    assert.ok(Math.abs(got[0] - out[0]) < 1e-3 && Math.abs(got[1] - out[1]) < 1e-3 && Math.abs(got[2] - world[2]) < 1e-3,
      `the belt's shader (${got.map((x) => x.toFixed(3))}) and its twin (${out.map((x) => x.toFixed(3))}) agree`);
    if (Math.hypot(out[0] - world[0], out[1] - world[1]) > 0.5) moved++;
    const py = 4 + lcg() * 20; const pz = cam[2] + (lcg() - 0.5) * 300;
    const ringLeaves = (node) => (node === S_.cameraPosition ? cam : [(lcg() - 0.5) * 30, py, pz]);
    const ringGot = evaluate(ringNode, (node) => {
      if (node.constructor.name === 'VaryingNode') return undefined;
      if (node.constructor.name !== 'AttributeNode') return ringLeaves(node);
      if (node._attributeName !== 'position') throw new Error(`no value for the attribute ${node._attributeName}`);
      return [3, py, pz];
    });
    assert.ok(Math.abs(ringGot[1] - partRing(py, pz, cam[1], cam[2])) < 1e-3, `the ring plane's shader (${ringGot[1]}) and its twin agree`);
  }
  assert.ok(moved >= 20, `samples that parted: ${moved}`);
});

ok('the_belt_leaves_the_flight_line_clear_and_the_ring_plane_is_flat', () => {
  const belt = spec.pieces.belt.geometry(T).getAttribute('position').array;
  let least = Infinity;
  let zMost = 0;
  for (let i = 0; i < belt.length; i += 3) {
    least = Math.min(least, Math.hypot(belt[i], belt[i + 1]));
    zMost = Math.max(zMost, Math.abs(belt[i + 2]));
  }
  assert.ok(least >= SPACE.BELT_INNER - 0.5, `no rock within ${SPACE.BELT_INNER - 0.5} units of the line: ${least.toFixed(2)}`);
  assert.ok(least * spec.pieces.belt.size[0] >= CLEAR, 'and at the smallest scale still outside the placer clearance');
  assert.ok(zMost < CELL, 'the belt is no longer than a cell');
  const ring = spec.pieces.ringplane.geometry(T).getAttribute('position').array;
  for (let i = 1; i < ring.length; i += 3) assert.equal(ring[i], 0, 'the ring plane has no height');
});

// ---------------------------------------------------------------- the runtime: made ahead, taken, dropped, jumped

/** Count what the space fill builds and frees, by build number: its pieces' geometries and its lives (the spec's functions wrapped). */
function spy() {
  const counts = { builds: 0, lifeBuilds: 0, geometry: [] };
  const originals = { geometry: {}, life: spec.life };
  for (const name of pieceNames('space')) {
    originals.geometry[name] = spec.pieces[name].geometry;
    spec.pieces[name].geometry = (t) => {
      const g = originals.geometry[name](t);
      if (name === 'planet') counts.builds++;
      counts.geometry.push(g);
      return g;
    };
  }
  spec.life = originals.life.map((make) => () => {
    const life = make();
    const build = life.build;
    life.build = (...a) => { counts.lifeBuilds++; return build(...a); };
    return life;
  });
  counts.restore = () => {
    for (const name of pieceNames('space')) spec.pieces[name].geometry = originals.geometry[name];
    spec.life = originals.life;
  };
  return counts;
}

await okLater('the_fill_is_made_ahead_on_the_real_record_and_a_take_builds_nothing', async () => {
  search('');
  const counts = spy();
  try {
    const { ctx, rt } = runtimeOf();
    const compiled = [];
    const reached = [];
    ctx.gpu.compile = (sc) => {
      compiled.push(sc.children.map((c) => c.name));
      sc.traverseVisible((o) => { if (o.isMesh) reached.push(o.name); });
      return new Promise((resolve) => { gate = resolve; });
    };
    const base = ctx.scene.children.length;
    rt.prepare('space', 7, frame());
    assert.equal(counts.builds, 1, 'built once, on the stage');
    assert.equal(counts.lifeBuilds, 2, 'its two lives built on the stage too');
    assert.ok(compiled.length === 1 && compiled[0].includes('fill'), `the compile sees the fill root: ${compiled}`);
    for (const want of ['fill-planet', 'fill-belt', 'fill-station', 'fill-ringplane', 'comets', 'hyperspace']) {
      assert.ok(reached.includes(want), `the compile reaches ${want} (visible objects: ${reached})`);
    }
    assert.equal(ctx.scene.children.length, base, 'nothing in the live scene yet');
    gate();
    await settle();
    rt.select('space');
    rt.build(7);
    assert.equal(counts.builds, 1, 'builds at the take: 0');
    assert.equal(counts.lifeBuilds, 2, 'life builds at the take: 0');
    assert.ok(live(ctx).root.parent === ctx.scene, 'the prepared root is the live one');
    assert.deepEqual(live(ctx).names, ['planet', 'belt', 'station', 'ringplane']);
    for (let i = 0; i < 6; i++) rt.update(frame({ z: -i * 3 }));
    assert.equal(counts.builds, 1, 'nor in the updates after');
    assert.ok(live(ctx).meshes.every((m) => m.parent === live(ctx).root), 'one draw per kind under the root');
    assert.equal(live(ctx).root.children.length, 4 + 2, 'four piece draws and two life draws, no more');
    // a cold take of the same world builds
    const cold = runtimeOf();
    cold.rt.select('space');
    cold.rt.build(7);
    assert.equal(counts.builds, 2, 'a take with no prepare builds its own');
  } finally {
    counts.restore();
  }
});

await okLater('a_dropped_prepare_frees_only_its_own_build_and_never_the_live_one', async () => {
  search('');
  const counts = spy();
  try {
    const { ctx, rt } = runtimeOf();
    rt.select('space');
    rt.build(5);
    rt.update(frame());
    const liveGeometry = counts.geometry.slice();
    const liveResources = new Set();
    live(ctx).root.traverse((o) => { if (o.geometry) liveResources.add(o.geometry); });
    // another world's prepare is not the case here: the same world with another seed is prepared (it is not the one on show's seed), then dropped
    rt.prepare('space', 6, frame());
    // space is the world on show: prepare of the world on show does nothing (nothing built)
    assert.equal(counts.builds, 1, 'the world on show is not prepared again');
    rt.prepare('tunnel', 6, frame());
    rt.prepare(null);
    gate();
    await settle();
    for (const g of liveGeometry) assert.ok(!disposed.has(g), 'the live build\'s geometry is not freed');
    for (const g of liveResources) assert.ok(!disposed.has(g), 'nor anything under the live root');
    // leaving space frees its own, once
    rt.select('ground');
    for (const g of liveGeometry) assert.ok(disposed.has(g), 'leaving frees the live fill');
    assert.equal(ctx.scene.children.length, 0, 'nothing of it is left in the scene');
    assert.equal(ctx.fill.live, null);
  } finally {
    counts.restore();
  }
});

await okLater('a_prepare_of_space_dropped_beside_another_world_frees_its_own_geometry_late', async () => {
  search('');
  const counts = spy();
  try {
    const { ctx, rt } = runtimeOf();
    rt.prepare('space', 9, frame());
    const own = counts.geometry.slice();
    assert.equal(own.length, 4);
    rt.prepare(null);
    for (const g of own) assert.ok(!disposed.has(g), 'not while its compile runs');
    gate();
    await settle();
    for (const g of own) assert.ok(disposed.has(g), 'then freed');
    assert.equal(ctx.fill.live, null, 'the ground has no fill to be freed');
    rt.select('space');
    rt.build(9);
    assert.equal(counts.builds, 2, 'the next take builds (the dropped one is gone)');
    for (const g of own) assert.ok(disposed.has(g));
  } finally {
    counts.restore();
  }
});

await okLater('a_jump_into_and_out_of_space_leaves_nothing_and_each_visit_starts_on_its_first_mood', async () => {
  search('');
  const { ctx, rt } = runtimeOf();
  const base = ctx.scene.children.length;
  for (const seed of [11, 12, 13]) {
    rt.prepare('space', seed, frame());
    gate();
    await settle();
    rt.select('space');
    rt.build(seed);
    rt.update(frame({ dt: 0 }));
    const want = ctx.fill.initialPair('space', seed);
    const w = rt.module.mood();
    assert.ok(Math.abs(w[want.a] - 1) < 1e-9 && w.reduce((a, b) => a + b) > 0.999, `seed ${seed}: the first frame shows the visit's first mood ${want.a}: ${w}`);
    for (let i = 0; i < 10; i++) rt.update(frame({ z: -i * 20 }));
    // out: into the tunnel (with its own fill), then the ground
    rt.prepare('tunnel', seed, frame());
    gate();
    await settle();
    rt.select('tunnel');
    rt.build(seed);
    rt.update(frame());
    assert.ok(ctx.fill.live.world === 'tunnel', 'the tunnel\'s fill replaced the space one');
    rt.select('ground');
    assert.equal(ctx.scene.children.length, base, 'leaving frees the fill and the bodies');
  }
});

// ---------------------------------------------------------------- the moods

await okLater('the_dome_mixes_the_moods_by_the_schedule_s_pair_and_a_word_forces_one', async () => {
  search('');
  const { ctx, rt } = runtimeOf();
  rt.select('space');
  rt.build(3);
  rt.update(frame({ dt: 0 }));
  const seen = new Set();
  // 12 minutes of flight at 30 u/s
  for (let i = 0; i < 12 * 60 * 3; i++) {
    rt.update(frame({ z: -i * 10, dt: 1 / 3 }));
    const w = rt.module.mood();
    assert.ok(Math.abs(w.reduce((a, b) => a + b) - 1) < 1e-6, 'the weights always sum to one');
    assert.ok(w.every((x) => x > -1e-9 && x < 1 + 1e-9));
    w.forEach((x, k) => { if (x > 0.99) seen.add(k); });
  }
  assert.ok(seen.size >= 3, `a long visit shows at least three moods: ${[...seen]}`);
  // each forced word
  MOODS.forEach((name, k) => {
    search(`space:${name}`);
    const c = runtimeOf();
    c.rt.select('space');
    c.rt.build(3);
    c.rt.update(frame({ dt: 0 }));
    for (let i = 0; i < 30; i++) c.rt.update(frame({ z: -i * 200, dt: 1 / 3 }));
    assert.deepEqual([...c.rt.module.mood()], MOODS.map((_, i) => (i === k ? 1 : 0)), `space:${name}`);
  });
  search('fill:off');
  const off = runtimeOf();
  off.rt.select('space');
  off.rt.build(3);
  off.rt.update(frame({ dt: 0 }));
  assert.equal(off.ctx.fill.live, null, 'fill:off builds no fill');
  for (let i = 0; i < 20; i++) off.rt.update(frame({ z: -i * 500, dt: 1 / 3 }));
  assert.deepEqual([...off.rt.module.mood()], [1, 0, 0, 0], 'and the dome keeps the veil');
  search('');
});

await okLater('a_world_made_ahead_never_reads_the_live_kit_s_run', async () => {
  search('');
  const { ctx, rt } = runtimeOf();
  rt.select('tunnel');
  rt.build(2);
  for (let i = 0; i < 4; i++) rt.update(frame({ z: -i * 30 }));
  // the tunnel's run is on show; space is made ahead: its weights are the visit's first pair, whatever the tunnel's pair is
  ctx.fill.surface.a = 3;
  ctx.fill.surface.b = 3;
  rt.prepare('space', 21, frame());
  const want = ctx.fill.initialPair('space', 21);
  // read the stage's weights through a world built on a stage context by hand
  const probe = MODULES.space;
  const sctx = Object.create(ctx);
  sctx.live = true;
  probe.build(sctx, 21);
  probe.update(sctx, frame({ dt: 0 }));
  const w = probe.mood();
  assert.ok(Math.abs(w[want.a] - 1) < 1e-9, `the stage world shows its first mood ${want.a}, not the tunnel's pair: ${w}`);
  probe.dispose(sctx);
  gate();
  await settle();
  rt.prepare(null);
});

ok('the_moods_ease_over_the_ease_time_and_a_still_holds_them', () => {
  assert.ok(MOOD_EASE > 0.3 && MOOD_EASE < 4);
  search('');
  const { ctx, rt } = runtimeOf();
  rt.select('space');
  rt.build(4);
  rt.update(frame({ dt: 0 }));
  const first = [...rt.module.mood()];
  // dt 0 never moves the weights, whatever the camera does
  for (let i = 0; i < 40; i++) rt.update(frame({ z: -i * 1000, dt: 0 }));
  assert.deepEqual([...rt.module.mood()], first, 'dt 0 holds');
  assert.ok(ctx.fill.live);
  // a pair change: after one MOOD_EASE the new weight is about 1 - 1/e, and the ease ends on the target
  const at = first.indexOf(Math.max(...first));
  const to = (at + 1) % 4;
  const pin = (a, b) => {
    for (const [key, v] of [['a', a], ['b', b], ['mix', 0]]) {
      Object.defineProperty(ctx.fill.surface, key, { get: () => v, set() {}, configurable: true });
    }
  };
  pin(to, to);
  const steps = Math.round(MOOD_EASE / 0.05);
  for (let i = 0; i < steps; i++) rt.update(frame({ dt: 0.05 }));
  const mid = [...rt.module.mood()];
  assert.ok(Math.abs(mid[to] - (1 - 1 / Math.E)) < 0.03, `one MOOD_EASE on, the new weight is 1 - 1/e: ${mid[to]}`);
  for (let i = 0; i < 400; i++) rt.update(frame({ dt: 0.05 }));
  assert.deepEqual([...rt.module.mood()], MOODS.map((_, i) => (i === to ? 1 : 0)), 'the ease ends exactly on the target');
});

// ---------------------------------------------------------------- the lives

const matrixOf = (mesh, i) => Array.from(mesh.instanceMatrix.array.subarray(i * 16, i * 16 + 16));
const shownComets = (mesh) => {
  let c = 0;
  for (let i = 0; i < SPACE.COMETS.pool; i++) if (mesh.instanceMatrix.array[i * 16] !== 0 || mesh.instanceMatrix.array[i * 16 + 1] !== 0 || mesh.instanceMatrix.array[i * 16 + 2] !== 0) c++;
  return c;
};
const DROP = { type: 'section', section: 'drop', flash: true };

await okLater('comets_one_always_drifts_and_more_launch_on_a_drop_s_entry_and_its_peaks_and_never_in_silence_or_still', async () => {
  search('');
  const run = (extra, steps = 20) => {
    const { ctx, rt } = runtimeOf();
    rt.select('space');
    rt.build(5);
    rt.update(frame({ dt: 0 }));
    const mesh = meshOf(ctx, 'comets');
    const before = shownComets(mesh);
    for (let i = 0; i < steps; i++) rt.update(frame({ ...extra(i), dt: 1 / 30 }));
    return { mesh, before, after: shownComets(mesh) };
  };
  const quiet = run(() => ({}), 40);
  assert.equal(quiet.before, 1, 'the ambient comet shows in a still frame');
  assert.equal(quiet.after, 1, 'and silence launches no more');
  const drop = run((i) => (i === 0 ? { events: [DROP] } : {}), 30);
  assert.equal(drop.after, 3, 'a drop\'s entry launches two comets beside the ambient one');
  const peaks = run((i) => (i === 0 ? { events: [{ type: 'peak' }], section: 'drop' } : {}), 30);
  assert.equal(peaks.after, 2, 'a peak in a drop launches one');
  const offDrop = run((i) => (i === 0 ? { events: [{ type: 'peak' }], section: 'build' } : {}), 30);
  assert.equal(offDrop.after, 1, 'a peak outside a drop launches none');
  const still = run((i) => (i === 0 ? { events: [DROP], level: 0 } : { level: 0 }), 30);
  assert.equal(still.after, 1, 'Still (level 0) launches none');
});

await okLater('the_ambient_comet_holds_in_a_still_moves_at_the_motion_level_and_is_the_same_twice', async () => {
  search('');
  const place = (level, steps) => {
    const { ctx, rt } = runtimeOf();
    rt.select('space');
    rt.build(6);
    rt.update(frame({ dt: 0, level }));
    const mesh = meshOf(ctx, 'comets');
    const start = matrixOf(mesh, 0);
    for (let i = 0; i < steps; i++) rt.update(frame({ dt: 1, level }));
    return { start, end: matrixOf(mesh, 0) };
  };
  const a = place(1, 10);
  const b = place(1, 10);
  assert.deepEqual(a.end, b.end, 'the same seed, the same comet');
  const still = place(0, 10);
  assert.deepEqual(still.end, still.start, 'level 0: it holds');
  assert.deepEqual(still.start, a.start, 'and shows where Full starts');
  const calm = place(0.5, 10);
  const moved = (p) => Math.hypot(p.end[12] - p.start[12], p.end[13] - p.start[13]);
  assert.ok(moved(a) > 0 && Math.abs(moved(calm) * 2 - moved(a)) < moved(a) * 0.05, `Calm moves half as far: ${moved(calm)} vs ${moved(a)}`);
});

await okLater('a_phone_prepare_builds_no_hyperspace_and_waits_for_the_effects', async () => {
  search('');
  const { ctx, rt } = runtimeOf();
  rt.prepare('space', 7, frame({ wfx: false }));
  await settle();
  rt.select('space');
  rt.build(7);
  assert.ok(meshOf(ctx, 'hyperspace') === undefined, 'a phone build has no hyperspace mesh');
  assert.deepEqual(live(ctx).late.map((l) => l.name), ['hyperspace'], 'it waits for the effects');
  for (let i = 0; i < 6; i++) rt.update(frame({ z: -10 * i }));
  gate();
  await settle();
  const mesh = meshOf(ctx, 'hyperspace');
  assert.ok(mesh !== undefined, 'the late hyperspace joined the fill once the effects came on');
  assert.equal(live(ctx).late.length, 0, 'nothing is left waiting');
  rt.update(frame({ z: -80, events: [DROP] }));
  assert.ok(mesh.count > 0, 'and it draws on a drop');
});

await okLater('hyperspace_stretches_on_a_drop_eases_back_and_never_shows_in_still_or_without_wfx', async () => {
  search('');
  const k = (extra) => {
    const { ctx, rt } = runtimeOf();
    rt.select('space');
    rt.build(8);
    rt.update(frame({ dt: 0, wfx: extra.wfx ?? true }));
    const mesh = meshOf(ctx, 'hyperspace');
    assert.equal(mesh.visible, true, 'always visible, so the prepare compiles it');
    assert.equal(mesh.count, 0, 'quiet: no lines drawn');
    const seen = [];
    for (let i = 0; i < 120; i++) {
      rt.update(frame({ ...(i === 0 ? extra : {}), dt: 1 / 30, level: extra.level ?? 1, wfx: extra.wfx ?? true }));
      { assert.equal(mesh.visible, true); seen.push(mesh.count > 0); }
    }
    return seen;
  };
  const drop = k({ events: [DROP] });
  assert.ok(drop[0] && drop[40], 'the lines show on the drop and hold');
  assert.equal(drop[119], false, 'and ease back out within the hold');
  assert.ok(k({ events: [{ type: 'peak' }], section: 'drop' })[0], 'a peak in a drop shows weaker lines');
  assert.ok(!k({ events: [DROP], level: 0 }).some(Boolean), 'Still: none');
  assert.ok(!k({ events: [DROP], wfx: false }).some(Boolean), 'no wfx: none');
  assert.ok(!k({ events: [{ type: 'beat' }] }).some(Boolean), 'a beat alone: none');
  const none = k({});
  assert.ok(!none.some(Boolean), 'silence: none');
});

// ---------------------------------------------------------------- purity, cost, the source

const bodyOf = (text, head, from = 0) => {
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

ok('the_fill_is_pure_and_the_lives_and_the_mood_ease_allocate_nothing_in_a_step', () => {
  const fill = src('worlds/fill/space.js');
  const tsl = src('tsl/space.js');
  const world = src('worlds/space.js');
  for (const text of [fill, tsl, world]) assert.doesNotMatch(text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, ''), /Math\.random|Date\.now|performance\.now|new Date/);
  const bodies = [
    ['comets update', bodyOf(fill, '    update(ctx, frame) {')],
    ['hyperspace update', bodyOf(fill, '    update(ctx, frame) {', fill.indexOf('const hyperspace'))],
    ['comets write', bodyOf(fill, '  const write = (cam) => {')],
    ['comets launch', bodyOf(fill, '  const launch = () => {')],
    ['comets place', bodyOf(fill, '  const place = (i, side, a, b, c, d) => {')],
    ['mood ease', bodyOf(world, '  const easeMoods = (ctx, f) => {')],
    ['draw', bodyOf(fill, 'const draw = (base, i) =>')],
  ];
  for (const [name, body] of bodies) {
    assert.ok(body.length > 20, `${name}: found`);
    assert.deepEqual(allocations(body), [], `${name} allocates`);
  }
  // the scan can fail
  assert.ok(allocations('{ x = { a: 1 }; }').length > 0);
  // the dome's shared nodes are computed once, before the mood branches
  for (const name of ['n', 'patch', 'dens', 'hue', 'band', 'bandN']) {
    assert.match(world, new RegExp(`const ${name} = [^;]*\\.toVar\\(\\);`), `${name} ends in .toVar()`);
  }
});

ok('every_piece_kind_arrives_already_faded_out', () => {
  const kinds = { planet: 'planet', belt: 'belt', station: 'station', ringplane: 'ring' };
  for (const [name, fade] of Object.entries(kinds)) {
    const pos = spec.pieces[name].geometry(T).getAttribute('position').array;
    let r = 0;
    for (let i = 0; i < pos.length; i += 3) r = Math.max(r, Math.hypot(pos[i], pos[i + 1], pos[i + 2]));
    const extent = r * spec.pieces[name].size[1];
    const [near, far] = FADE[fade];
    assert.ok(near < far, `${name}: a fade`);
    assert.ok(far <= WINDOW.ahead + 0.15 * CELL - extent, `${name}: far ${far} <= ${WINDOW.ahead} + 0.15 cell - extent ${extent.toFixed(0)}`);
  }
});

ok('the_pieces_and_lives_share_no_resource_between_builds', () => {
  const a = spec.pieces.planet;
  assert.notEqual(a.geometry(T), a.geometry(T), 'a geometry per call');
  const ctx = context();
  assert.notEqual(a.material(ctx), a.material(ctx), 'a material per call');
  for (const name of pieceNames('space')) {
    const m = spec.pieces[name].material(ctx);
    assert.ok(m.colorNode && m.opacityNode, `${name}: a colour and an opacity`);
  }
});

console.log(`${n} ok`);
