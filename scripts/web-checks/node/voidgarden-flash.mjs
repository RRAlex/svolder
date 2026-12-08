/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's flash patterns (themes/voidgarden/tsl/flash.js LEVELS and BODIES, layers/flash.js,
// tsl/hits.js holdOf and the camera flash's held frame, vj/conductor.js startHit): each pattern's strength over its length is
// pure and has its own shape (blinders: a pulse a beat; strobe run: 4, then 8, then 16 flashes; ring burst: one lit ring;
// camera flash: white, then a slow fade; sweep), every body builds its nodes, the pass is made on the first flash hit and warmed
// before it shows, the camera flash holds its frame only at Full where the budget affords the heavy VJ items, every forced word
// fires and Still / reduced motion fire none, and nothing in a step allocates. Run: node voidgarden-flash.mjs [part of a case's name].
// `VG_THEME` points the harness at another copy of the theme (the base, to see a case red).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { songOf } from './fixtures/vj-songs.mjs';
import { helperBody, allocations, scanModule } from './fixtures/alloc-scan.mjs';

const THEME = process.env.VG_THEME ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const load = (path) => import(`${THEME}${path}`);
const read = (path) => readFileSync(new URL(`${THEME}${path}`, import.meta.url), 'utf8');

let n = 0;
const only = process.argv[2];
const ok = async (name, fn) => {
  if (only && !name.includes(only)) return;
  await fn();
  n++;
  console.log('ok', name);
};

const state = await load('vj/state.js');
const hits = await load('tsl/hits.js');
const flashTsl = await load('tsl/flash.js');
const { flashLayer } = await load('layers/flash.js');
const { createFeed } = await load('scene-wire.js');
const { createMemory } = await load('vj/memory.js');
const { levelOf: motionLevel } = await load('layers/light-rig.js');
const { debugOf } = await load('debug.js');
const T = await import(new URL('vendor/three.webgpu.js', THEME));
const S = await import(new URL('vendor/three.tsl.js', THEME));

const NAMES = ['blinders', 'strobe-run', 'ring-burst', 'sweep', 'camflash'];
const { levelOf, LEVELS, BLINDER_BEATS, STROBE_RUN } = flashTsl;
const grid = (f, steps = 4000) => Array.from({ length: steps + 1 }, (_, i) => f(i / steps));
/** The number of separate lit stretches of a level over the hit (a rise above `lit` after a drop below it). */
const pulses = (f, lit = 0.25) => {
  let c = 0;
  let on = false;
  for (const v of grid(f)) {
    if (!on && v > lit) { c++; on = true; } else if (on && v < lit * 0.4) on = false;
  }
  return c;
};

await ok('every_flash_pattern_has_a_level_that_is_pure_in_range_and_zero_at_both_ends', async () => {
  assert.deepEqual(Object.keys(LEVELS).sort(), [...NAMES].sort());
  assert.deepEqual([...hits.NO_BODY].filter((k) => NAMES.includes(k)), [], 'the flash patterns have their bodies');
  for (const name of NAMES) {
    assert.equal(levelOf(name, 0, 0.3), 0, `${name} starts dark`);
    assert.ok(levelOf(name, 1, 0.3) < 1e-9, `${name} ends dark`);
    let top = 0;
    for (const p of grid((x) => x)) {
      const v = levelOf(name, p, 0.3);
      assert.ok(v >= 0 && v <= 1.0000001, `${name} at ${p}: ${v}`);
      assert.equal(v, levelOf(name, p, 0.3), 'pure');
      top = Math.max(top, v);
    }
    assert.ok(top > 0.9, `${name} reaches full strength (${top})`);
  }
});

await ok('the_blinders_pulse_once_a_beat_the_strobe_run_flashes_1_2_4_a_beat_the_ring_once_and_the_camera_flash_fades_slowly', async () => {
  assert.equal(pulses((p) => levelOf('blinders', p)), BLINDER_BEATS, 'a pulse each beat');
  const run = (a, b) => pulses((p) => levelOf('strobe-run', a + (b - a) * p, 0), 0.12);
  const [c0, c1, c2, c3] = STROBE_RUN.cuts;
  const got = [run(c0, c1 - 1e-6), run(c1, c2 - 1e-6), run(c2, c3 - 1e-6)];
  assert.deepEqual(got, [2, 2, 4], `1, 2, then 4 flashes a beat over a bar's cuts (${got})`);
  assert.equal(pulses((p) => levelOf('strobe-run', p), 0.12), 8, '8 flashes over the run');
  // the crest grows over the run
  const crest = (a, b) => Math.max(...grid((p) => levelOf('strobe-run', a + (b - a) * p), 1000));
  assert.ok(crest(0.9, 1) > crest(0, 0.1), 'the last flashes are brighter than the first');
  assert.equal(pulses((p) => levelOf('ring-burst', p)), 1);
  assert.equal(pulses((p) => levelOf('sweep', p)), 1);
  // camflash: white by 4 % of its length, then a fade that is still over a third at half way
  assert.ok(levelOf('camflash', 0.04) > 0.999);
  assert.ok(levelOf('camflash', 0.5) > 0.2 && levelOf('camflash', 0.5) < 0.6, `slow fade (${levelOf('camflash', 0.5)})`);
  let last = 1;
  for (let p = 0.04; p <= 1; p += 0.01) { const v = levelOf('camflash', p); assert.ok(v <= last + 1e-9, 'never rises again'); last = v; }
});

await ok('the_strobe_run_speeds_up_at_30_and_60_frames_a_second_at_any_frame_phase_and_tempo', async () => {
  // the flashes a viewer sees: the draws' own times, the module's own level; a flash is a rise above `lit` from below it
  for (const bpm of [100, 120, 140, 160]) {
    const dur = 4 * (60 / bpm);
    for (const fps of [30, 60]) {
      for (const phase of [0, 0.25, 0.5, 0.75]) {
        const seen = [0, 0, 0];
        let was = 0;
        for (let t = (phase / fps); t < dur; t += 1 / fps) {
          const p = t / dur;
          const v = levelOf('strobe-run', p, 0.3);
          if (v > 0.1 && was <= 0.1) seen[p < STROBE_RUN.cuts[1] ? 0 : p < STROBE_RUN.cuts[2] ? 1 : 2]++;
          was = v;
        }
        assert.deepEqual(seen, [2, 2, 4], `${bpm} bpm at ${fps} fps, frame phase ${phase}: flashes seen per step ${seen}`);
        assert.ok(seen[0] / (STROBE_RUN.cuts[1] - STROBE_RUN.cuts[0]) < seen[1] / (STROBE_RUN.cuts[2] - STROBE_RUN.cuts[1]) + 1e-9, 'each step is at least as fast as the one before');
      }
    }
  }
});

await ok('every_body_builds_its_nodes_with_the_real_tsl_and_the_material_holds_them_all', async () => {
  const u = { time: S.uniform(0), colA: S.uniform(new T.Vector3(1, 0.4, 0.2)), colB: S.uniform(new T.Vector3(0.2, 0.4, 1)) };
  const { material, uniforms } = flashTsl.createFlashMaterial({ T, S, u });
  assert.ok(material.fragmentNode, 'a fragment node');
  assert.deepEqual(Object.keys(flashTsl.BODIES).sort(), [...NAMES].sort());
  for (const name of NAMES) {
    const body = flashTsl.BODIES[name]({ T, S, u, uniforms });
    assert.ok(body.rgb && body.alpha, `${name}: colour and cover`);
  }
});

await ok('the_strobe_run_dims_the_picture_between_its_flashes_and_no_other_pattern_does_and_the_material_is_premultiplied_over', async () => {
  const { darkOf, DARKS } = flashTsl;
  assert.deepEqual(Object.keys(DARKS), ['strobe-run']);
  let lit = 0;
  let dim = 0;
  for (const p of grid((x) => x)) {
    const d = darkOf('strobe-run', p, 0.3);
    assert.ok(d >= 0 && d <= STROBE_RUN.dim + 1e-9, `dark in range at ${p}`);
    if (levelOf('strobe-run', p) > 0.3) { lit++; assert.ok(d < 0.1, 'no dimming while a flash is lit'); }
    if (d > STROBE_RUN.dim * 0.9) dim++;
  }
  assert.ok(lit > 100 && dim > 100, `both phases exist (${lit} lit, ${dim} dim samples)`);
  assert.equal(darkOf('strobe-run', 0), 0);
  assert.equal(darkOf('strobe-run', 1), 0);
  for (const name of NAMES.filter((k) => k !== 'strobe-run')) assert.equal(darkOf(name, 0.5), 0, `${name} never dims`);
  const u = { time: S.uniform(0), colA: S.uniform(new T.Vector3(1, 1, 1)), colB: S.uniform(new T.Vector3(1, 1, 1)) };
  const { material, uniforms } = flashTsl.createFlashMaterial({ T, S, u });
  assert.ok(material.blending === T.CustomBlending && material.blendSrc === T.OneFactor && material.blendDst === T.OneMinusSrcAlphaFactor && !material.premultipliedAlpha);
  assert.equal(uniforms.dark.value, 0);
  let got = null;
  flashTsl.createFlashMaterial({ T, S, u, bodies: { sweep: (parts) => { got = parts; return { rgb: S.vec3(1), alpha: S.float(1) }; } } });
  assert.ok(got.uniforms.dark && !('held' in got), 'a body gets the pass\'s uniforms and no held pair');
});

// ---------------------------------------------------------------- the pass on the real layer

function rig(bodies, canvas = null) {
  const log = [];
  const renderer = {
    autoClear: true, toneMapping: 0, outputColorSpace: 'srgb', getDrawingBufferSize: (v) => v.set(1280, 800), render() {},
  };
  if (canvas) renderer.getCanvasTarget = () => canvas;
  const camera = new T.PerspectiveCamera(55, 1.6, 0.05, 400);
  camera.lookAt(0, 0, -10);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  const u = { time: S.uniform(0), calm: S.uniform(0), colA: S.uniform(new T.Vector3(1, 1, 1)), colB: S.uniform(new T.Vector3(0, 0, 1)) };
  const ctx = { T, S, gpu: { renderer }, u, hero: { at: { x: 2, y: 1, z: -10 } } };
  const layer = flashLayer(ctx, bodies ? { bodies } : {});
  const quadRender = T.QuadMesh.prototype.render;
  T.QuadMesh.prototype.render = function render() { log.push({ level: layer.state.level, kind: layer.state.kind, capture: this.material.name === 'vg-flash-capture' }); };
  const V = state.createV();
  return {
    ctx, renderer, layer, log, V, camera,
    hit: (kind, age, dur = 2, k = 1) => Object.assign(V.hit, { kind, age, dur, k, seed: 300 }),
    frame: () => ({ dt: 0.05, vj: V, camera }),
    done() { T.QuadMesh.prototype.render = quadRender; },
  };
}

await ok('each_pattern_warms_before_it_shows_on_the_real_layer_and_the_level_follows_its_own_row', async () => {
  for (const name of NAMES) {
    const r = rig();
    r.layer.build(1);
    r.hit(name, 0.02);
    r.layer.update(r.frame());
    r.layer.over();
    assert.equal(r.log.length, 1, `${name}: the warm draw`);
    assert.equal(r.log[0].level, 0, `${name}: the warm shows nothing`);
    assert.equal(r.layer.state.warmed, 1);
    let p = 0;
    for (const q of grid((x) => x, 2000)) if (levelOf(name, q, (300 % 1024) / 1024) > levelOf(name, p, (300 % 1024) / 1024)) p = q;
    r.hit(name, 2 * p);
    r.layer.update(r.frame());
    assert.ok(Math.abs(r.layer.state.level - levelOf(name, p, (300 % 1024) / 1024)) < 1e-9, `${name}: the level of the row`);
    assert.ok(r.layer.state.level > 0.3, `${name}: lit at its crest (${r.layer.state.level})`);
    r.layer.over();
    assert.equal(r.log.length, 2, `${name}: drawn at strength`);
    assert.equal(r.layer.state.made, 1);
    r.done();
  }
});

await ok('the_layer_draws_the_strobe_runs_dark_with_no_light_and_sets_the_dark_uniform', async () => {
  let seen = null;
  const spy = { 'strobe-run': (parts) => { seen = parts.uniforms; return { rgb: S.vec3(1), alpha: S.float(1) }; } };
  const r = rig(spy);
  r.layer.build(1);
  r.hit('strobe-run', 0.02);
  r.layer.update(r.frame());
  r.layer.over();
  let p = 0;
  for (const q of grid((x) => x, 4000)) if (levelOf('strobe-run', q) === 0 && flashTsl.darkOf('strobe-run', q) > flashTsl.darkOf('strobe-run', p)) p = q;
  r.hit('strobe-run', 2 * p);
  r.layer.update(r.frame());
  assert.equal(seen.level.value, 0, 'no light between flashes');
  assert.ok(seen.dark.value > 0.3, `dimmed (${seen.dark.value})`);
  r.layer.over();
  assert.equal(r.log.length, 2, 'drawn for the dark alone');
  r.hit('strobe-run', 2 * p, 2, 0.5);
  r.layer.update(r.frame());
  assert.ok(Math.abs(seen.dark.value - 0.5 * flashTsl.darkOf('strobe-run', p, 300 / 1024)) < 1e-9, 'the hit strength scales it');
  r.V.hit.kind = null;
  r.layer.update(r.frame());
  assert.equal(seen.dark.value, 0);
  r.done();
});

await ok('the_ring_bursts_centre_is_the_records_place_projected_with_y_down', async () => {
  let seen = null;
  const spy = { 'ring-burst': (parts) => { seen = parts.uniforms; return { rgb: S.vec3(1), alpha: S.float(1) }; } };
  const r = rig(spy);
  r.layer.build(1);
  r.hit('ring-burst', 0.1);
  r.layer.update(r.frame());
  const c = seen.centre.value;
  assert.ok(c.x > 0.5, `a record to the right of the view's middle is right of 0.5 (${c.x})`);
  assert.ok(c.y < 0.5, `a record above the view's middle is above it, y down: under 0.5 (${c.y})`);
  r.ctx.hero.at = { x: -2, y: -1, z: -10 };
  r.layer.update(r.frame());
  assert.ok(c.x < 0.5 && c.y > 0.5, `left and below: x under, y over 0.5 (${c.x}, ${c.y})`);
  r.done();
});

// ---------------------------------------------------------------- the held frame

await ok('the_camera_flash_copies_the_finished_picture_once_per_hit_where_the_hit_holds_and_skips_no_draw', async () => {
  const canvas = {};
  const r = rig(null, canvas);
  r.layer.build(1);
  r.hit('camflash', 0.02);
  r.V.hit.hold = true;
  r.layer.update(r.frame());
  r.layer.over();
  assert.deepEqual(r.log.map((l) => l.capture), [true, false], 'the warm draws the copy, then the pass, both at no strength');
  assert.equal(r.layer.state.captured, 0, 'the warm is not a held hit');
  r.hit('camflash', 0.2);
  r.layer.update(r.frame());
  r.layer.over();
  assert.deepEqual(r.log.slice(2).map((l) => l.capture), [true, false], 'the first frame of the hold: the copy, then the flash over it');
  for (const age of [0.4, 0.8, 1.2]) {
    r.hit('camflash', age);
    r.layer.update(r.frame());
    r.layer.over();
  }
  assert.equal(r.layer.state.captured, 1, 'one copy for the whole hit');
  assert.equal(r.log.filter((l) => l.capture).length, 2, 'warm plus one');
  r.V.hit.seed = 301;
  r.hit('camflash', 0.2);
  r.V.hit.seed = 301;
  r.layer.update(r.frame());
  r.layer.over();
  assert.equal(r.layer.state.captured, 2, 'the next hit copies again');
  r.V.hit.hold = false;
  r.V.hit.seed = 302;
  r.layer.update(r.frame());
  r.layer.over();
  assert.equal(r.layer.state.captured, 2, 'a hit that does not hold copies nothing');
  assert.equal(r.layer.state.made, 1);
  // Motion falls below Full mid-hit: the held frame is dropped (no copy, the hold uniform off)
  r.V.hit.seed = 303;
  r.V.hit.hold = true;
  r.V.level = 0.5;
  r.layer.update(r.frame());
  r.layer.over();
  assert.equal(r.layer.state.captured, 2, 'below Full a held hit copies nothing');
  r.V.level = 1;
  r.done();
  // a held hit where the renderer has no canvas target: no capture, drawn as the plain flash
  const bare = rig();
  bare.layer.build(1);
  bare.hit('camflash', 0.02);
  bare.V.hit.hold = true;
  bare.layer.update(bare.frame());
  bare.layer.over();
  bare.hit('camflash', 0.2);
  bare.V.hit.hold = true;
  bare.layer.update(bare.frame());
  bare.layer.over();
  assert.equal(bare.layer.state.captured, 0, 'no capture without a canvas target');
  assert.ok(bare.log.length === 2 && bare.log.every((l) => !l.capture), 'the pass alone is drawn');
  bare.done();
  const V = state.neutral(state.createV());
  assert.equal(V.hit.hold, false);
  Object.assign(V, { level: 1 });
  Object.assign(V.hit, { kind: 'camflash', hold: true, age: 0.5, dur: 2 });
  assert.equal(hits.holdOf(V), false, 'the scene skips no draw for it: the held picture is the flash pass\'s copy');
});

await ok('a_strobe_run_stops_when_motion_drops_to_calm_in_its_length_and_the_other_patterns_do_not', async () => {
  const r = rig();
  r.layer.build(1);
  r.hit('strobe-run', 0.02);
  r.layer.update(r.frame());
  r.layer.over();
  r.hit('strobe-run', 1.9);
  r.V.level = 0.5;
  r.layer.update(r.frame());
  assert.equal(r.layer.state.kind, null, 'a jerky pattern is not shown at Calm');
  assert.equal(r.layer.state.level, 0);
  r.hit('blinders', 0.5, 2, 0.5);
  r.layer.update(r.frame());
  assert.equal(r.layer.state.kind, 'blinders', 'a soft one is, at half strength');
  r.done();
});

/** One session with a forced hit word through the real conductor: the hits that started and whether each held. */
function session(motionName, force, afford, seconds = 400) {
  const store = new Map();
  const memory = createMemory({ store: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } });
  const feed = createFeed({ memory, force });
  const level = motionLevel(motionName, false);
  feed.director.state.seed = 12.34;
  const out = [];
  const song = songOf('edm', { seed: 3, bars: null });
  for (const step of song.steps(20)) {
    if (step.t > seconds) break;
    const events = feed.director.step(step.dt, {
      frame: step.frame, raw: step.raw, values: step.values, now: step.t * 1000, offsetMs: 0, mute: false, pause: false,
    });
    feed.vj.step(step.dt, {
      director: feed.director.state, values: step.values, events, level, afford, wallMs: step.t * 1000,
      jump: (i, c, k) => feed.director.jump(i, c, events, k),
    });
    for (const e of events) if (e.type === 'vj-hit') out.push({ kind: e.kind, hold: feed.vj.V.hit.hold });
  }
  return out;
}

await ok('the_conductor_sets_the_hold_for_a_camera_flash_at_full_with_the_heavy_rung_and_for_nothing_else', async () => {
  const on = session('full', { hit: 'camflash' }, { drift: 1, vjfx: true, wfx: true });
  assert.ok(on.length > 0 && on.every((h) => h.kind === 'camflash' && h.hold === true), `held (${JSON.stringify(on.slice(0, 2))})`);
  const shed = session('full', { hit: 'camflash' }, { drift: 1, vjfx: false, wfx: true });
  assert.ok(shed.length > 0 && shed.every((h) => h.hold === false), 'the heavy rung is shed: the flash without the hold');
  const calm = session('calm', { hit: 'camflash' }, { drift: 1, vjfx: true, wfx: true });
  assert.ok(calm.every((h) => h.hold === false), 'Calm never holds');
  const other = session('full', { hit: 'blinders' }, { drift: 1, vjfx: true, wfx: true });
  assert.ok(other.length > 0 && other.every((h) => h.kind === 'blinders' && h.hold === false), 'another hit does not hold');
});

await ok('every_forced_flash_word_fires_at_full_and_none_fires_at_still_or_reduced_motion', async () => {
  const afford = { drift: 1, vjfx: true, wfx: true };
  for (const name of NAMES) {
    assert.deepEqual(debugOf(`?vg-debug=hit:${name}`).unknown, [], `hit:${name} is a word`);
    const full = session('full', { hit: name }, afford, 300);
    assert.ok(full.some((h) => h.kind === name), `hit:${name} fires at Full`);
    assert.equal(session('still', { hit: name }, afford, 300).length, 0, `hit:${name} fires none at Still`);
    assert.equal(motionLevel('full', true), 0);
    if (name === 'strobe-run') assert.equal(session('calm', { hit: name }, afford, 300).length, 0, 'a strobe run is never shown at Calm');
  }
});

await ok('nothing_in_a_step_of_the_flash_pass_or_the_levels_allocates', async () => {
  const layerSrc = read('layers/flash.js');
  assert.deepEqual(scanModule(layerSrc, ['over', 'drawNow'], { skip: ['drop', 'make'], min: 1 }), []);
  const tsl = read('tsl/flash.js');
  for (const h of ['sweepLevel', 'blindersLevel', 'strobeLevel', 'ringLevel', 'camflashLevel', 'levelOf']) {
    const b = helperBody(tsl, h);
    assert.ok(b !== null, `${h} found`);
    assert.deepEqual(allocations(b), [], `${h} allocates`);
  }
  const hs = read('tsl/hits.js');
  for (const h of ['holdOf']) assert.deepEqual(allocations(helperBody(hs, h) ?? '@'), [], `${h} allocates`);
  const cond = read('vj/conductor.js');
  assert.ok(/h\.hold = kind === 'camflash'/.test(cond), 'the pick sets the hold');
});

console.log(`${n} cases`);
