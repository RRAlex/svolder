/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the rule that everything a visit shows was compiled before it shows (0.46.0): the real layers over a synthetic song
// (the director, the VJ, the time it holds and turns, the camera and the worlds made ahead, as the page wires them) with a renderer that draws nothing and notes what
// each compile is given. A live frame that shows a material no compile saw is a failure, named with the object, where it was made and
// when. What the renderer keys a build by is what is compared: the material and its version, its side, blending and transparency, the
// winding, and the object itself for a mesh of many instances. Of the passes over the picture (tsl/post.js) the late compile alone is
// here; what a draw of them builds is in voidgarden_hitch.py, with a renderer. Run: node voidgarden-firstshow.mjs [song kind]
import assert from 'node:assert/strict';
import { songOf } from './fixtures/vj-songs.mjs';
import { cases, n } from './tally.mjs';

const THEME = '../../../bins/svolderd/web/themes/voidgarden';
const load = (path) => import(`${THEME}/${path}`);
const T = await load('vendor/three.webgpu.js');
const S = await load('vendor/three.tsl.js');
const { createLayers } = await load('layers.js');
const { createRig } = await load('motion.js');
const { createFeed, createBuildHold } = await load('scene-wire.js');
const { createTimewarp } = await load('vj/timewarp.js');
const { createV } = await load('vj/state.js');
const { isPlace, loadPlaces, placesReady } = await load('proto/places.js');
const { palette } = await load('palette.js');

const kind = process.argv[2] ?? 'edm';
const { okLater: ok } = cases();

// where each object was added from, for the message
const bornAt = new WeakMap();
const add = T.Object3D.prototype.add;
const PLACE = /themes\/voidgarden\/(?!vendor)([\w/.-]+\.js)[^:]*:(\d+)/;
T.Object3D.prototype.add = function addNoted(...objects) {
  const places = new Error().stack.split('\n').map((line) => PLACE.exec(line)).filter(Boolean).map((m) => `${m[1]}:${m[2]}`);
  for (const o of objects) if (o?.isObject3D && !bornAt.has(o)) bornAt.set(o, places.slice(0, 3).join(' < '));
  return add.apply(this, objects);
};

/** Every drawable the renderer would draw in `scene` now. */
function drawables(scene, f) {
  scene.updateMatrixWorld();
  scene.traverseVisible((o) => { if ((o.isMesh || o.isSprite || o.isLine || o.isPoints) && o.material) f(o); });
}

/** What the renderer keys the builds of `o` by, drawn with `count` instances. */
function keysOf(o, count) {
  const many = !o.isInstancedMesh && count > 1 ? o.uuid : '';
  const flipped = o.isMesh && o.matrixWorld.determinant() < 0;
  return [o.material].flat().filter(Boolean).map((m) => [m.uuid, m.version, m.side, m.transparent, m.blending, many, flipped].join('|'));
}

/** `minutes` of a song from `seed`, the world effects on or off by `effects(t)`, the drawn places of `places` among the worlds: what a
 * live frame showed that no compile saw. */
async function visit(seed, minutes, effects, places = []) {
  const known = new Set();
  const missed = [];
  const compile = (scene, _camera, show) => {
    show?.(true);
    drawables(scene, (o) => {
      // a mesh whose instances come and go is compiled as it stands, and an empty one as the many it will show
      for (const count of typeof o.count === 'number' ? [o.count, 0, 2] : [1]) for (const key of keysOf(o, count)) known.add(key);
    });
    show?.(false);
    return Promise.resolve();
  };
  const caps = { tier: 'webgl2', compute: true, neighbours: false, timestamps: false, maxParticles: 40000 };
  let note = null; // what each drawn object is held against, from the second frame on
  const renderer = {
    compute() {}, getDrawingBufferSize: (v) => v.set(1280, 800), getClearColor() {}, getClearAlpha: () => 1, setClearColor() {},
    getRenderTarget: () => null, setRenderTarget() {},
    // a layer's own draw into its own target; a pass of one quad over a target (the stored ground's) is made with the page
    render: (scene) => { if (note) drawables(scene, (o) => { if (bornAt.has(o)) note(o); }); },
  };
  const gpu = { T, S, tier: caps.tier, caps, renderer, render() {}, compile };
  const feed = createFeed();
  feed.director.state.seed = seed;
  feed.director.state.places = places;
  const drawn = new Set();
  const layers = createLayers(gpu, { seed });
  const atmosphere = layers.list.find((l) => l.name === 'atmosphere');
  const rig = createRig({ seed });
  const hold = createBuildHold();
  const timewarp = createTimewarp();
  const D = feed.director.state;
  let vjSeed = null;
  let rigSeed = seed;
  let frames = 0;
  let held = 0;
  let worlds = 0;
  let next = null;
  const colours = palette(null, { title: `song ${seed}`, artist: 'nobody' });
  let at = 0;
  const seen = (o) => {
    for (const key of keysOf(o, o.count)) {
      if (known.has(key)) continue;
      known.add(key);
      missed.push(`${o.type} at ${at.toFixed(1)} s in ${layers.world}, effects ${effects(at)}, made at ${bornAt.get(o)}`);
    }
  };
  for (const step of songOf(kind, { seed, bars: Math.ceil(minutes * 32) }).steps(30)) {
    if (step.t > minutes * 60) break;
    // the promises of the worlds and pieces made ahead settle between frames
    if (frames % 10 === 0) await new Promise((resolve) => { setImmediate(resolve); });
    frames++;
    const wfx = effects(step.t);
    const now = step.t * 1000;
    const events = feed.director.step(step.dt, { frame: step.frame, raw: step.raw, values: step.values, now, offsetMs: 0, mute: false, pause: false });
    if (D.seed !== vjSeed) { vjSeed = D.seed; feed.vj.reseed(vjSeed, D.worldKind); }
    feed.vj.step(step.dt, {
      director: D, values: step.values, events, level: 1, afford: { drift: 1, vjfx: true, wfx: true }, wallMs: now,
      jump: (name, count, key) => feed.director.jump(name, count, events, key), holdBuild: hold.active,
    });
    rig.step(step.dt, { motion: 'full', features: step.values, cues: {}, director: D, events, vj: feed.vj.V, aspect: 1.6, terrain: layers.ctx.terrain });
    if (D.seed !== rigSeed) { rigSeed = D.seed; rig.reseed(D.seed); }
    // a bullet, a stutter or a rewind hands the layers a frame of no time
    const warped = timewarp.step(step.dt, { cam: rig.cam, u: rig.u, t: D.time, V: feed.vj.V, events, director: D, terrain: layers.ctx.terrain ?? undefined, gapS: 0 });
    if (warped.dt === 0) held++;
    if (layers.seed === D.seed && layers.asked === D.worldKind) hold.wait(false, step.t);
    else if (!hold.wait(layers.waiting(D.seed, D.worldKind) === true, step.t)) {
      atmosphere.setWfx(wfx);
      layers.build(D.seed, D.worldKind);
      worlds++;
      if (isPlace(D.worldKind)) drawn.add(D.worldKind);
    }
    for (const e of events) if (e.type === 'vj-prepare') next = e;
    if (next && frames > 2) { layers.prepare(next.kind, next.seed); next = null; }
    layers.update({
      t: warped.t, dt: warped.dt, cam: warped.cam, u: { ...warped.u, light: 1 }, budget: { q: 1, back: 1, wfx, drift: 1, vjfx: true, lenses: 3 }, palette: colours,
      seed: D.seed, events, director: D, section: D.section, cues: {}, vj: feed.vj.V, looping: true,
      live: { running: true, silent: false, features: step.values, raw: step.raw, values: step.values },
    });
    if (frames === 1) {
      // the page's first compile, before the first picture
      layers.ctx.skyWarm?.(true);
      compile(layers.ctx.scene);
      layers.ctx.skyWarm?.(false);
      continue;
    }
    // and the late one of all that is hidden, asked with the first picture
    if (frames === 2) compile(layers.ctx.scene, null, layers.showAll);
    at = step.t;
    note = seen;
    drawables(layers.ctx.scene, seen);
  }
  layers.dispose();
  return {
    missed, frames, worlds, held, drawn: [...drawn],
  };
}

await ok('a_visit_shows_nothing_that_no_compile_saw', async () => {
  const r = await visit(1, 5, () => true);
  assert.ok(r.worlds >= 6 && (kind !== 'edm' || r.held > 0), `the visit passes through worlds (${r.worlds}) and held time (${r.held} frames)`);
  assert.deepEqual(r.missed, [], `${r.missed.length} shown uncompiled in ${r.frames} frames`);
});

await ok('nor_does_a_visit_whose_budget_sheds_the_world_effects_and_takes_them_back', async () => {
  const r = await visit(4, 3, (t) => Math.floor(t / 7) % 2 === 0);
  assert.ok(r.worlds >= 4, `the visit passes through worlds (${r.worlds})`);
  assert.deepEqual(r.missed, [], `${r.missed.length} shown uncompiled in ${r.frames} frames`);
});

await ok('nor_does_a_visit_to_the_drawn_lands_and_scenes', async () => {
  await loadPlaces();
  assert.equal(placesReady().length, 13);
  const r = await visit(2, 6, (t) => Math.floor(t / 40) % 3 !== 2, placesReady());
  console.log(`     ${r.worlds} worlds, drawn: ${r.drawn.join(' ')}`);
  assert.ok(r.drawn.length >= 3, `the visit passes through drawn places (${r.drawn})`);
  assert.deepEqual(r.missed, [], `${r.missed.length} shown uncompiled in ${r.frames} frames`);
});

await ok('the_late_compile_makes_every_pass_of_the_stages_and_a_live_moment_waits_for_it', async () => {
  let target = null;
  const made = [];
  const ends = [];
  const renderer = {
    depth: true,
    compute() {},
    getDrawingBufferSize: (v) => v.set(1280, 800),
    getRenderTarget: () => target,
    setRenderTarget: (to) => { target = to; },
    compileAsync: (quad) => { made.push(quad.material); return new Promise((resolve) => { ends.push(resolve); }); },
  };
  const caps = { tier: 'webgl2', compute: true, neighbours: false, timestamps: false, maxParticles: 4000 };
  const layers = createLayers({ T, S, tier: caps.tier, caps, renderer, render() {}, compile: () => Promise.resolve() }, { seed: 1 });
  const { post } = layers.list.find((l) => l.name === 'post');
  const { moments } = post.stages;
  // the first draw builds the picture's shader, and with it the shards' and the wire's own passes
  S.setCurrentStack(S.stack());
  moments.uv(S.vec2(0, 0));
  S.setCurrentStack(null);
  const V = createV();
  V.level = 1;
  Object.assign(V.moment, { kind: 'shatter', age: 0.6, dur: 4, k: 1, seed: 3 });
  const shows = (looping) => { post.setVj(V, { looping, budget: { vjfx: true }, events: [] }); return moments.strengths.shatter.value > 0; };
  assert.ok(shows(true), 'a page that compiles nothing late waits for nothing');
  const late = layers.ctx.chain.warmLate();
  assert.equal(shows(true), false, 'a live moment waits');
  assert.equal(shows(false), true, 'a still does not');
  let over = false;
  late.then(() => { over = true; });
  while (!over) { ends.splice(0).forEach((end) => end()); await new Promise((resolve) => { setImmediate(resolve); }); }
  const failed = (await late).filter((end) => end.status === 'rejected').map((end) => String(end.reason));
  assert.deepEqual(failed, [], 'no step fails');
  // the scene's copy the stages hold, the last picture's, the drift's two, the shards' and the wire's
  assert.equal(new Set(made).size, 6, `the materials compiled (${made.length})`);
  assert.equal(shows(true), true, 'and the moment shows once they are made');
  layers.dispose();
});

await ok('a_shader_still_being_made_as_the_scene_is_left_finds_all_it_reads', async () => {
  // a compile on WebGL2 pauses between objects, so a body of the shader can run after the scene was let go
  const { WORLD_KINDS } = await load('worlds/index.js');
  const caps = { tier: 'webgl2', compute: true, neighbours: false, timestamps: false, maxParticles: 4000 };
  const renderer = { compute() {}, getDrawingBufferSize: (v) => v.set(1280, 800) };
  const run = (body) => {
    S.setCurrentStack(S.stack());
    try { body(); return null; } catch (e) { return `${e.message} ${String(e.stack).match(PLACE)?.slice(1).join(':') ?? ''}`; } finally { S.setCurrentStack(null); }
  };
  const broken = [];
  let bodies = 0;
  for (const world of WORLD_KINDS) {
    const layers = createLayers({ T, S, tier: caps.tier, caps, renderer, render() {}, compile: () => Promise.resolve() }, { seed: 1 });
    layers.build(8, world);
    const all = new Set();
    layers.ctx.scene.traverse((o) => {
      for (const m of [o.material].flat()) {
        for (const key of ['colorNode', 'opacityNode', 'positionNode', 'fragmentNode', 'outputNode', 'vertexNode']) {
          const body = m?.[key]?.shaderNode?.jsFunc;
          if (body) all.add(body);
        }
      }
    });
    const good = [...all].filter((body) => run(body) === null);
    bodies += good.length;
    layers.dispose();
    for (const body of good) {
      const why = run(body);
      if (why) broken.push(`${world}: ${why}`);
    }
  }
  assert.ok(bodies > 20, `bodies that run here (${bodies})`);
  assert.deepEqual(broken, [], `${broken.length} of ${bodies} bodies need what leaving took`);
});

console.log(`voidgarden-firstshow: ${n} passed`);
process.exit(0);
