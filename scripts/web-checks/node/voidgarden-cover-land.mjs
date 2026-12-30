/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the cover's landscape (themes/voidgarden/layers/cover-land-plan.js, cover-land-flight.js, cover-land.js):
// the columns' outlines fit and differ; a white, a black, a plain and a portrait cover all keep their light and their
// relief; the field comes up on a bar line, lies flat in a hush, shoots up with the drop, goes under and comes once; the
// camera clears every top on its way and has walls beside it, and takes and gives back the flight's own camera without a
// jump; at Calm it never dives; the real layer sinks the land, gives it back and lets everything go; and it is in about one
// visit in twelve, never with a city, the blobs or a melt. Run: node voidgarden-cover-land.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { bareGpu } from './fixtures/bare-gpu.mjs';
import { cases } from './tally.mjs';

const WEB = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url);
const PLAN = await import(process.env.COVER_LAND_PLAN ?? new URL('layers/cover-land-plan.js', WEB).href);
const { createFlight } = await import(process.env.COVER_LAND_FLIGHT ?? new URL('layers/cover-land-flight.js', WEB).href);
const {
  CORNERS, COVER_LAND, DEMO_S, createDemo, createHeights, createOutlines, createStage, demoOf, dressCover, fieldOf, fitsVisit,
} = PLAN;

const { okLater: ok } = cases(process.argv[2]);
const DT = 1 / 60;
/** The songs of about five and a half minutes the real director and VJ play through. */
const SONGS = Number(process.env.SONGS ?? 12);

/** A picture for `field` from `at(x, y)` (shares from the top left) -> [r, g, b]. */
function picture(field, at) {
  const { cols, rows } = field;
  const out = new Uint8ClampedArray(cols * rows * 4);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) out.set([...at(x / (cols - 1), y / (rows - 1)), 255], (y * cols + x) * 4);
  }
  return out;
}
const COVERS = {
  sunset: (x, y) => [230 - 150 * y, 90 + 60 * Math.sin(x * 9), 60 + 140 * y],
  white: () => [252, 252, 250],
  black: () => [4, 4, 6],
  few: (x) => (x < 0.5 ? [220, 30, 40] : [20, 24, 30]),
};
const lum = (p, o) => 0.2126 * p[o] + 0.7152 * p[o + 1] + 0.0722 * p[o + 2];
const each = (field, fn) => { for (let z = 0; z < field.rows; z++) for (let x = 0; x < field.cols; x++) fn(x, z, z * field.cells + x); };

/** A whole life to the made-up track: `see(state, pose, t, heights)` at each step. */
function live(field, dressed, see, { calm = false, rig = null, ducks = true } = {}) {
  const flight = createFlight(field);
  const heights = createHeights(field, dressed);
  heights.carve(flight.offLane);
  const place = { x: 3, y: 2, z: -200 };
  flight.lay(place, heights.standsAt, () => 0);
  const stage = createStage();
  const demo = createDemo();
  const base = rig ?? { x: 0, y: 6, z: place.z + field.halfZ + COVER_LAND.ahead, lookX: 0, lookY: 4, lookZ: -100, fov: 58, roll: 0 };
  const eye = { x: 0, y: 0, z: 0 };
  for (let t = DT; t < DEMO_S; t += DT) {
    demoOf(t, DT, demo);
    const s = stage.step(DT, { ...demo, ok: true, ready: true, live: true, calm, returned: false, bars: 4, grid: 1, long: field.halfZ / 75 });
    if (demo.kick) heights.kick(field.cols / 2, field.rows / 2, demo.kick);
    const cam = { ...base };
    flight.pose(cam, s, place, 16 / 9);
    eye.x = (cam.x - place.x) / field.pitch + (field.cols - 1) / 2;
    eye.y = cam.y - place.y;
    eye.z = (place.z - cam.z) / field.pitch + (field.rows - 1) / 2;
    heights.step(DT, t, s, demo, s.since >= 0 && !calm && ducks ? eye : null);
    see(s, cam, t, heights, place, flight);
  }
  return stage.state;
}

await ok('outlines_fit_and_no_two_neighbours_are_alike', () => {
  const o = createOutlines(24);
  while (!o.step(5));
  const at = (x, z, k) => (z * 24 * CORNERS + x * CORNERS + k) * 4;
  const areas = [];
  for (let z = 3; z < 21; z++) {
    for (let x = 3; x < 21; x++) {
      const mx = o.table[at(x, z, 0) + 3];
      const mz = o.table[at(x, z, 1) + 3];
      let area = 0;
      for (let k = 0; k < CORNERS; k++) {
        const a = at(x, z, k);
        const b = at(x, z, (k + 1) % CORNERS);
        const [ax, az, bx, bz] = [o.table[a] - mx, o.table[a + 1] - mz, o.table[b] - mx, o.table[b + 1] - mz];
        const cross = ax * bz - az * bx;
        assert.ok(cross > -1e-6, `column ${x},${z}: the outline turns one way round its middle`);
        area += cross / 2;
        // the corner is nearer to its own middle than to a neighbour's
        const code = o.table[a + 2];
        const [nx, nz] = [(code % 5) - 2, Math.floor(code / 5) - 2];
        assert.ok(nx || nz, 'an edge faces a neighbour');
        const n = [nx + o.table[at(x + nx, z + nz, 0) + 3], nz + o.table[at(x + nx, z + nz, 1) + 3]];
        assert.ok(Math.hypot(ax, az) < Math.hypot(o.table[a] - n[0], o.table[a + 1] - n[1]) + 1e-6, `column ${x},${z} reaches into its neighbour`);
      }
      areas.push(area);
    }
  }
  const mean = areas.reduce((a, b) => a + b) / areas.length;
  assert.ok(mean > 0.85 && mean < 1, `the columns fill the ground: ${mean.toFixed(3)}`);
  assert.ok(new Set(areas.map((a) => a.toFixed(3))).size > areas.length * 0.5, 'they differ');
});

await ok('every_cover_keeps_its_light_and_its_relief', () => {
  for (const [name, at] of Object.entries(COVERS)) {
    const field = fieldOf(1);
    const { pixels, kinds } = dressCover(picture(field, at), field);
    let mean = 0;
    let h = 0;
    let hh = 0;
    let n = 0;
    each(field, (x, z, i) => {
      for (let c = 0; c < 4; c++) assert.ok(Number.isFinite(pixels[i * 4 + c]) && Number.isFinite(kinds[i * 4 + c]), `${name}: a number`);
      mean += lum(pixels, i * 4);
      h += pixels[i * 4 + 3];
      hh += pixels[i * 4 + 3] ** 2;
      n++;
    });
    mean /= n;
    const spread = Math.sqrt(hh / n - (h / n) ** 2);
    assert.ok(mean < 0.45, `${name}: glass that can still take light: ${mean.toFixed(3)}`);
    assert.ok(spread > 0.12, `${name}: a landscape, not a slab: ${spread.toFixed(3)}`);
  }
  // the picture's bottom row is the near one, and its colour is its own
  const field = fieldOf(1);
  const { pixels, kinds } = dressCover(picture(field, (x, y) => (y > 0.5 ? [200, 20, 20] : [20, 20, 200])), field);
  assert.ok(pixels[0] > pixels[2] * 5, 'near: the bottom of the picture');
  const last = (field.rows - 1) * field.cells * 4;
  assert.ok(pixels[last + 2] > pixels[last] * 5, 'far: its top');
  assert.ok(kinds[(48 * field.cells + 48) * 4] < 0.1, 'a coloured column is not taken for grey');
  const grey = dressCover(picture(field, COVERS.white), field).kinds;
  assert.ok(grey[(48 * field.cells + 48) * 4] > 0.9, 'a white one is');
});

await ok('a_portrait_keeps_its_shape', () => {
  const f = fieldOf(0.66);
  assert.equal(f.rows, f.cells);
  assert.ok(Math.abs(f.cols / f.rows - 0.66) < 0.02);
  assert.ok(f.halfX < f.halfZ);
  live(f, dressCover(picture(f, COVERS.sunset), f), () => {});
});

await ok('it_rises_lies_flat_in_the_hush_and_shoots_up_with_the_drop', () => {
  const field = fieldOf(1);
  const dressed = dressCover(picture(field, COVERS.sunset), field);
  const seen = {};
  const phases = [];
  let flat = Infinity;
  let tall = 0;
  let before = 0;
  const state = live(field, dressed, (s, cam, t, heights) => {
    if (phases.at(-1) !== s.phase) phases.push(s.phase);
    seen[s.phase] ??= t;
    let top = -Infinity;
    each(field, (x, z, i) => { top = Math.max(top, heights.table[i * 4]); });
    assert.ok(Number.isFinite(top));
    if (s.phase === 'stand' && s.press < 0.1) before = Math.max(before, top);
    if (s.press > 0.9) flat = Math.min(flat, top);
    if (s.phase === 'run' && s.since > 1.2) tall = Math.max(tall, top);
  });
  assert.deepEqual(phases, ['off', 'rise', 'stand', 'run', 'leave', 'off']);
  assert.equal(state.done, true, 'once');
  const beat = (n) => (n * 60) / 124;
  assert.ok(Math.abs(seen.rise - beat(2)) < 0.05, `up on the bar line: ${seen.rise}`);
  assert.ok(Math.abs(seen.run - beat(18)) < 0.05, `up with the drop: ${seen.run} for ${beat(18)}`);
  assert.ok(flat < 2.4, `flat in the hush: ${flat.toFixed(1)}`);
  assert.ok(before > 5 && tall > before * 1.4, `${before.toFixed(1)} before the drop, ${tall.toFixed(1)} after it`);
});

await ok('it_waits_for_its_moment', () => {
  const base = {
    ok: true, ready: true, live: true, calm: false, bpm: 120, loud: 0.5, part: 'build', tension: 0.3, pending: false, drop: false, beat: true, bar: true,
    returned: false, bars: 4, grid: 1, long: 1,
  };
  const rises = (over) => createStage().step(DT, { ...base, ...over }).phase === 'rise';
  assert.ok(rises({}), 'a build');
  assert.ok(rises({ part: 'groove', returned: true }), 'a section that is back');
  assert.ok(rises({ part: 'groove', bars: 8, grid: 8 }), 'a phrase line');
  assert.ok(rises({ part: 'drop', bars: 8, grid: 8 }), 'a phrase line of a long drop');
  assert.ok(rises({ part: 'groove', bars: 12, grid: 12 }), 'half a phrase after one that was taken');
  for (const [why, over] of Object.entries({
    'off a bar line': { bar: false }, 'not made yet': { ready: false }, silence: { live: false }, 'something else on': { ok: false },
    'a groove too early': { part: 'groove' }, 'off the phrase': { part: 'groove', bars: 9, grid: 9 }, 'a drop under way': { part: 'drop', returned: true },
  })) assert.ok(!rises(over), why);
  // a warned drop lands on the next beat, and one that never comes gives way to the phrase line
  const run = (at) => {
    const g = createStage();
    let n = 0;
    for (let t = 0; t < 60; t += DT, n++) {
      const beat = Math.floor(t * 2) !== Math.floor((t - DT) * 2);
      const b = Math.floor(t * 2);
      g.step(DT, { ...base, beat: n === 0 || beat, bar: n === 0 || (beat && b % 4 === 0), grid: Math.floor(b / 4), ...at(t) });
      if (g.state.phase === 'run') return t;
    }
    return Infinity;
  };
  assert.ok(Math.abs(run((t) => ({ pending: t > 6.2 })) - 6.5) < 0.05, 'a warned drop');
  assert.ok(run(() => ({ part: 'groove', bars: 8, returned: true })) < 17, 'no drop at all');
  assert.ok(run(() => ({})) <= 33, 'a build without end');
});

await ok('the_camera_clears_the_tops_and_has_walls_beside_it', () => {
  for (const [name, at] of Object.entries(COVERS)) {
    for (const aspect of [1, 0.66]) {
      const field = fieldOf(aspect);
      const dressed = dressCover(picture(field, at), field);
      let least = Infinity;
      let walls = 0;
      let steps = 0;
      const fly = (s, cam, t, heights, place) => {
        if (s.phase !== 'run' || s.since < 1.2) return;
        const cx = (cam.x - place.x) / field.pitch + (field.cols - 1) / 2;
        const cz = (place.z - cam.z) / field.pitch + (field.rows - 1) / 2;
        if (cz < 4 || cz > field.rows - 8) return;
        steps++;
        let beside = -Infinity;
        for (let b = -6; b <= 6; b++) {
          for (let a = -12; a <= 12; a++) {
            const [x, z] = [Math.round(cx) + a, Math.round(cz) + b];
            if (x < 0 || z < 0 || x >= field.cols || z >= field.rows) continue;
            const top = place.y + heights.table[(z * field.cells + x) * 4];
            const d = Math.hypot(x - cx, z - cz) * field.pitch;
            if (d < 1.6) least = Math.min(least, cam.y - top);
            else beside = Math.max(beside, top - cam.y);
          }
        }
        if (beside > 1.5) walls++;
      };
      // the lane itself is clear, before any column has to give way to the camera
      live(field, dressed, fly, { ducks: false });
      assert.ok(least > 0, `${name} ${aspect}: the lane is clear of itself by ${least.toFixed(2)}`);
      least = Infinity;
      walls = 0;
      steps = 0;
      live(field, dressed, fly);
      assert.ok(steps > 100, `${name}: it flies through`);
      assert.ok(least > 0.6, `${name} ${aspect}: over the tops by ${least.toFixed(2)}`);
      assert.ok(walls / steps > 0.6, `${name} ${aspect}: between the columns ${(walls / steps).toFixed(2)} of the way`);
    }
  }
});

await ok('the_camera_is_taken_and_given_back_without_a_jump', () => {
  const field = fieldOf(1);
  const dressed = dressCover(picture(field, COVERS.sunset), field);
  const rig = { x: 1, y: 6, z: -63, lookX: 0, lookY: 4, lookZ: -100, fov: 58, roll: 0 };
  for (const calm of [false, true]) {
    let last = rig;
    let quickest = 0;
    let low = Infinity;
    live(field, dressed, (s, cam) => {
      const step = Math.hypot(cam.x - last.x, cam.y - last.y, cam.z - last.z) / DT;
      quickest = Math.max(quickest, step);
      if (s.since > 0 && s.phase === 'run') low = Math.min(low, cam.y);
      last = cam;
    }, { calm, rig });
    assert.ok(quickest < (calm ? 130 : 220), `calm ${calm}: ${quickest.toFixed(0)} units a second at most`);
    if (calm) assert.ok(low > 25, `Calm never dives: ${low.toFixed(1)}`);
    else assert.ok(low < 16, `low through it: ${low.toFixed(1)}`);
    for (const k of Object.keys(rig)) assert.ok(Math.abs(last[k] - rig[k]) < 1e-6, `${k} is the flight's own again`);
  }
});

// the real layer over a drawn-by-code GPU
const T = await import(new URL('vendor/three.webgpu.js', WEB).href);
const S = await import(new URL('vendor/three.tsl.js', WEB).href);
const { createLayers } = await import(new URL('layers.js', WEB).href);
const { coverLandLayer } = await import(new URL('layers/cover-land.js', WEB).href);
const compiled = [];
const gpu = bareGpu(T, S, 'webgpu', { compile: (scene) => { compiled.push(scene); return Promise.resolve(); } });
/** A document whose canvases give a picture by code, there only while the layer under test runs. */
const doc = {
  createElement: () => {
    const c = { width: 1, height: 1 };
    c.getContext = () => ({
      drawImage() {}, getImageData: () => ({ data: picture({ cols: c.width, rows: c.height }, COVERS.sunset) }),
    });
    return c;
  },
};
/** One frame of the cover's landscape: its camera, then its update. */
function run(f) {
  globalThis.document = doc;
  try {
    f.cam = ctx.coverLand.aim(f);
    coverland.update(f);
  } finally {
    delete globalThis.document;
  }
  return f.cam;
}
const COVER = { width: 256, height: 256 };
const layers = createLayers(gpu, { seed: 0 });
const { ctx } = layers;
const pick = (name) => layers.list.find((l) => l.name === name);
const [land, coverland, melt, liquid, city] = ['land', 'coverland', 'melt', 'liquid', 'city'].map(pick);
const rigCam = () => ({ x: 0, y: 8, z: 0, lookX: 0, lookY: 5, lookZ: -40, fov: 58, roll: 0, aspect: 16 / 9, anchorY: 8, anchorZ: 0 });
const frameOf = (seed, cam, over = {}) => ({
  t: 0, dt: 1 / 30, cam, camera: ctx.camera, caps: ctx.caps, u: { light: 1, loud: 0.6, bass: 0.5 }, events: [], section: 'build', cues: {}, looping: true, seed,
  live: { silent: false, scene: 1, features: { loud: 0.6 }, bands: null, song: null }, budget: { wfx: true, vjfx: true, water: 1, rings: 1 },
  director: { seed, beat: 0, bpm: 120, section: 'build', pending: null, fadeDir: 0, groove: { energy: 0.6 } }, vj: { part: 'build', tension: 0.4 }, ...over,
});

await ok('a_held_second_is_one_picture', () => {
  ctx.coverPicture = COVER;
  layers.build(7, 'ground');
  const still = (seconds) => {
    ctx.coverLand.hold(seconds);
    const f = frameOf(7, rigCam(), { looping: false, dt: 0 });
    f.camera.updateMatrixWorld();
    const cam = { ...run(f) };
    const { phase, heights, count } = ctx.coverLand.probe();
    return { cam, phase, heights: heights ? Array.from(heights) : null, count: { ...count } };
  };
  const phases = new Map([[7, 'stand'], [8.6, 'stand'], [11.4, 'run'], [16.2, 'leave']]);
  for (const [seconds, phase] of phases) {
    const first = still(seconds);
    assert.equal(first.phase, phase, `at ${seconds} s`);
    assert.ok(first.heights.every(Number.isFinite), `every height is a number at ${seconds} s`);
    still(3);
    assert.deepEqual(still(seconds), first, `${seconds} s again is the same picture`);
  }
  ctx.coverLand.hold(null);
  const free = frameOf(7, rigCam(), { looping: false, dt: 0 });
  const own = { ...free.cam };
  assert.deepEqual({ ...run(free) }, own, 'let go, the camera is the flight\'s own');
  assert.equal(coverland.object.children.length === 0 || coverland.object.children[0].children.every((m) => !(m.geometry.instanceCount > 0)), true, 'and nothing of it is drawn');
});

await ok('a_new_cover_is_the_one_that_rises', async () => {
  ctx.coverPicture = COVER;
  let seed = 1;
  for (; seed < 400; seed++) {
    layers.build(seed, 'ground');
    run(frameOf(seed, rigCam()));
    if (ctx.coverLand.picked) break;
  }
  const making = async (frames) => {
    for (let n = 0; n < frames; n++) {
      run(frameOf(seed, rigCam()));
      if (n % 30 === 29) await new Promise((r) => { setTimeout(r, 0); });
    }
  };
  await making(240);
  const { made, ready, field } = ctx.coverLand.probe();
  assert.ok(ready, 'it is ready beside the frame');
  await making(60);
  assert.equal(ctx.coverLand.probe().made, made, 'and made once');
  ctx.coverPicture = { width: 128, height: 256 };
  await making(240);
  const next = ctx.coverLand.probe();
  assert.equal(next.made, made + 1, 'another cover: made again, once');
  assert.ok(next.ready && next.field.cols < field.cols, 'in the new shape');
  ctx.coverPicture = null;
  await making(3);
  assert.equal(ctx.coverLand.probe().ready, false, 'no cover any more: nothing rises');
});

await ok('what_rides_the_land_is_compiled_as_it_is_drawn', async () => {
  // the renderer's key for shaders holds the id of a mesh drawn many times: compiled under another, they are built again as it rises
  ctx.coverPicture = COVER;
  compiled.length = 0;
  for (let seed = 1; seed < 400; seed++) {
    layers.build(seed, 'ground');
    run(frameOf(seed, rigCam()));
    if (!ctx.coverLand.picked) continue;
    for (let n = 0; n < 240; n++) run(frameOf(seed, rigCam()));
    break;
  }
  await new Promise((r) => { setTimeout(r, 0); });
  assert.ok(ctx.coverLand.probe().ready, 'it is made');
  const made = compiled.flatMap((scene) => scene.children);
  assert.ok(ctx.riders.length > 10, 'plants ride the land');
  for (const { mesh } of ctx.riders) {
    const twin = made.find((o) => o !== mesh && o.uuid === mesh.uuid);
    assert.ok(twin, 'every one of them is compiled, under its own id');
    assert.ok(twin.count > 1, 'as many instances');
    assert.notEqual(twin.material, mesh.material, 'in the material that goes under');
    assert.equal(twin.geometry, mesh.geometry);
  }
});

await ok('the_land_goes_under_and_comes_back_and_all_is_let_go', async () => {
  ctx.coverPicture = COVER;
  let seed = 1;
  let f;
  for (; seed < 400; seed++) {
    layers.build(seed, 'ground');
    run(f = frameOf(seed, rigCam()));
    if (ctx.coverLand.picked) break;
  }
  assert.ok(ctx.coverLand.picked, 'a seed that has it');
  assert.notEqual(ctx.city, true);
  assert.notEqual(ctx.liquid.shown, true);
  const own = ctx.riders.map((r) => r.mesh.material);
  // a kind that is planted, one that never is, one that is planted while the field stands
  const [planted, bare, late] = ctx.riders.map((r) => r.mesh);
  planted.count = 40;
  const gone = new Set();
  let phases = '';
  let deepest = 0;
  let most = 0;
  let watched = null;
  for (let n = 0; n < 60 * 30; n++) {
    const cam = rigCam();
    const beat = (n / 30) * 2;
    f = frameOf(seed, cam, { events: Math.floor(beat) !== Math.floor(beat - 1 / 15) ? [{ type: 'beat' }, { type: 'kick', amp: 1 }] : [] });
    f.director.beat = beat;
    f.director.pending = beat > 40 ? 'drop' : null;
    run(f);
    if (f.cam !== cam) assert.deepEqual(cam, rigCam(), 'the flight\'s own camera is left alone');
    for (const layer of [land, melt, liquid, city]) layer.update(f);
    await null;
    const p = coverland.probe();
    if (p.ready && !watched) {
      watched = p.materials;
      for (const m of watched) m.addEventListener('dispose', () => gone.add(m));
    }
    if (!phases.endsWith(p.phase[0])) phases += p.phase[0];
    most = Math.max(most, p.count.near * 145 + p.count.middle * 49 + p.count.far * 17);
    assert.ok(!ctx.melt.probe().on, 'no melt in this visit');
    if (p.phase === 'stand') {
      deepest = Math.min(deepest, ctx.melt.lift(p.place.x, p.place.z, 3) - 3);
      assert.equal(ctx.melt.lift(p.place.x + 500, p.place.z, 3), 3, 'the land far off stays');
      assert.equal(ctx.land.melting, true);
      assert.ok(planted.material !== own[0], 'the plants go under with it');
      assert.ok(bare.material === own[1], 'an empty draw keeps its own material: another one would be built on the spot');
      if (late.count > 0) assert.ok(late.material !== own[2], 'and wears the other once something is planted');
      late.count = 3;
    }
  }
  planted.count = 0;
  late.count = 0;
  assert.equal(phases, 'orsrlo', 'its whole life, once');
  assert.ok(deepest < -12, `the land is under the field: ${deepest.toFixed(1)}`);
  assert.ok(most > 60000 && most < 260000, `corners in a frame at most: ${most}`);
  assert.equal(ctx.land.melting, false);
  ctx.riders.forEach((r, i) => assert.ok(r.mesh.material === own[i], 'the flora wears its own again'));
  assert.equal(ctx.melt.lift(0, 0, 3), 3);
  assert.equal(gone.size, watched.length, 'every material is let go');
  assert.equal(coverland.object.children.length, 0);
  console.log('    corners in a frame at most:', most, ' materials:', watched.length, ' compiles:', compiled.length);
});

await ok('a_page_that_was_away_or_goes_still_has_its_land_at_once', async () => {
  ctx.coverPicture = COVER;
  for (const [why, over] of [['away', { gapS: 8 }], ['Still', { u: { light: 0, loud: 0.6, bass: 0.5 } }]]) {
    let seed = 1;
    const step = (n, more = {}) => {
      const f = frameOf(seed, rigCam(), { events: n % 15 === 0 ? [{ type: 'beat' }] : [], ...more });
      f.director.beat = n / 15;
      run(f);
      return f;
    };
    for (; seed < 400; seed++) {
      layers.build(seed, 'ground');
      step(0);
      if (ctx.coverLand.picked) break;
    }
    let n = 1;
    for (; n < 900 && !(ctx.coverLand.up && ctx.coverLand.state.t > 4); n++) {
      step(n);
      await null;
    }
    assert.ok(ctx.coverLand.up, `${why}: it is up first`);
    const cam = rigCam();
    const f = step(n, { cam, ...over });
    assert.equal(ctx.coverLand.up, false, `${why}: the land is back in the same picture`);
    assert.equal(ctx.land.melting, false, why);
    assert.equal(f.cam, cam, `${why}: from the flight's own camera`);
    for (let k = 0; k < 300; k++) step(n + k);
    assert.equal(ctx.coverLand.staged, false, `${why}: and it does not come again in this visit`);
  }
});

await ok('it_never_comes_where_it_should_not', async () => {
  const facts = { kind: 'ground', cover: true, scene: 1 };
  assert.ok(fitsVisit(facts));
  for (const over of [{ cover: false }, { scene: 0 }, { city: true }, { blobs: true }, { melt: true }, { bars: true }, { wfx: false }, { level: 0 }, { kind: 'mirror' }, { kind: 'cave' }, { taken: true }]) {
    assert.ok(!fitsVisit({ ...facts, ...over }), JSON.stringify(over));
  }
  ctx.coverPicture = null;
  for (let seed = 1; seed < 60; seed++) {
    layers.build(seed, 'ground');
    run(frameOf(seed, rigCam()));
    assert.equal(ctx.coverLand.picked, false, 'no cover');
  }
  // another show had this scene, or this one was on a few scenes ago (vj/turns.js)
  ctx.coverPicture = COVER;
  const had = { free: 0, taken: 0 };
  for (const [key, cover] of [['free', true], ['taken', false]]) {
    for (let seed = 1; seed < 60; seed++) {
      layers.build(seed, 'ground');
      run(frameOf(seed, rigCam(), { turns: { cover } }));
      await null;
      had[key] += ctx.coverLand.picked ? 1 : 0;
    }
  }
  assert.ok(had.free > 0 && had.taken === 0, JSON.stringify(had));
});

await ok('it_is_in_some_of_the_visits_and_a_picked_one_has_its_time', async () => {
  const { createFeed } = await import(new URL('scene-wire.js', WEB).href);
  const { heardOf, songOf } = await import('./fixtures/vj-songs.mjs');
  ctx.coverPicture = COVER;
  const seen = {
    visits: 0, second: 0, ground: 0, picked: 0, rose: 0, flew: 0, whole: 0, longest: 0, by: {}, none: {},
  };
  for (let song = 0; song < SONGS; song++) {
    const feed = createFeed();
    const { state } = feed.director;
    state.seed = 12.34 + song * 7.7;
    let scene = -1;
    let visit = null;
    let world = null;
    let moments = 0;
    const close = () => {
      if (!visit) return;
      seen.visits++;
      if (scene > 0) seen.second++;
      if (visit.kind === 'ground' && scene > 0) seen.ground++;
      if (!visit.picked) return;
      seen.picked++;
      if (visit.rose !== null) {
        seen.rose++;
        const why = `${visit.part}`;
        seen.by[why] = (seen.by[why] ?? 0) + 1;
      }
      else seen.none[visit.last] = (seen.none[visit.last] ?? 0) + 1;
      if (visit.flew) seen.flew++;
      if (visit.over) seen.whole++;
    };
    for (const step of songOf('edm', { seed: song, bars: 176 }).steps(24)) {
      const events = feed.director.step(step.dt, heardOf(step));
      const { V } = feed.vj;
      const staged = ctx.coverLand.staged;
      feed.vj.step(step.dt, {
        director: state, values: step.values, events, level: 1, afford: { drift: 1, vjfx: true, wfx: true }, wallMs: step.t * 1000, staged,
        jump: (index, cover, kind) => feed.director.jump?.(index, cover, events, kind),
      });
      if (staged && visit) {
        assert.ok(!V.warp.kind && !V.journey.kind, `song ${song}: the world changes under the field`);
        if (V.moment.kind && V.moment.age === 0) moments++;
      }
      const at = `${state.seed}:${state.worldKind}`;
      if (at !== world) {
        close();
        world = at;
        scene++;
        layers.build(state.seed, state.worldKind ?? 'ground');
        visit = { kind: state.worldKind ?? 'ground', picked: null, rose: null, flew: false, over: false, part: '' };
      }
      if (visit.picked === false) continue;
      const f = frameOf(state.seed, rigCam(), {
        dt: step.dt, events, director: state, vj: V, section: state.section,
      });
      f.live.scene = scene;
      f.live.features = step.values;
      run(f);
      await null;
      visit.picked = ctx.coverLand.picked;
      if (!visit.picked) continue;
      const { phase, done } = ctx.coverLand.state;
      if (phase !== 'off' && visit.rose === null) {
        visit.rose = feed.vj.scenes.bars;
        visit.part = V.part;
      }
      visit.last = `${V.part} bar ${feed.vj.scenes.bars}`;
      if (phase === 'run') visit.flew = true;
      if (done) visit.over = true;
      if (feed.vj.scenes.bars > seen.longest) seen.longest = feed.vj.scenes.bars;
    }
    close();
    assert.equal(moments, 0, `song ${song}: a crazy moment over the field`);
    layers.build(1, 'mirror');
  }
  console.log('   ', JSON.stringify(seen));
  const share = seen.rose / seen.visits;
  console.log('    of all visits:', share.toFixed(3), ' one in', (1 / share).toFixed(1));
  assert.ok(share > 1 / 24 && share < 1 / 9, `one visit in ${(1 / share).toFixed(1)}`);
  assert.ok(seen.rose >= seen.picked * 0.8, `picked ones that had it: ${seen.rose} of ${seen.picked}`);
  assert.ok(seen.flew >= seen.rose * 0.9, `and flew: ${seen.flew} of ${seen.rose}`);
});

await ok('the_made_up_track_gets_through_on_a_slow_page', async () => {
  ctx.coverPicture = COVER;
  layers.build(1, 'ground');
  const real = ctx.coverLand;
  const slow = coverLandLayer(ctx, { asked: 'demo' });
  slow.build(1);
  ctx.coverLand.pace = 4;
  let phases = '';
  const step = async (more = {}) => {
    const f = frameOf(1, rigCam(), { dt: 0.1, ...more });
    globalThis.document = doc;
    f.cam = ctx.coverLand.aim(f);
    slow.update(f);
    delete globalThis.document;
    if (!phases.endsWith(ctx.coverLand.state.phase[0])) phases += ctx.coverLand.state.phase[0];
    await null;
  };
  for (let n = 0; n < 300 && ctx.coverLand.state.phase !== 'stand'; n++) await step();
  assert.equal(phases, 'ors', 'it rises');
  await step({ gapS: 6 });
  assert.equal(phases, 'orso', 'a gap gives the land back');
  for (let n = 0; n < 60; n++) await step();
  assert.ok(phases.startsWith('orsorsrl'), `sixty frames on it has risen again, stood, flown and gone: ${phases}`);
  slow.dispose();
  ctx.coverLand = real;
});
layers.dispose();
