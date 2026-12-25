/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's air (themes/voidgarden/layers/shafts.js, tsl/shafts.js, the `shafts:` and `haze:` words, the
// hook in the post composite): the pick is pure and seeded (the haze varies per visit within bounds), every world kind has its
// haze row, the haze is written into the composite's air (not drawn over the finished frame) and keeps its rise across a
// budget swap, the shafts' pass is made only while shown and when the scene's depth exists, is shed by the budget, a still
// draws it whole, its drift follows the Motion level, the light sits where the sun is (or at the top edge, or the tunnel's far
// end), and the colours are the palette's roles, computed per frame. Run: node voidgarden-air.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { WORLD_KINDS } from '../../../bins/svolderd/web/themes/voidgarden/worlds/index.js';

const WEB = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url);
const T = await import(new URL('vendor/three.webgpu.js', WEB).href);
const S = await import(new URL('vendor/three.tsl.js', WEB).href);
const { createLayers, ORDER } = await import(new URL('layers.js', WEB).href);
const {
  ACCENT_TOUCH, HAZE_VARY, IN_S, KINDS, SHAFT_SHARE, TINT, pickAir, roleColours, shaftsLayer,
} = await import(new URL('layers/shafts.js', WEB).href);
const { AIR, DRIFT, createAir } = await import(new URL('tsl/shafts.js', WEB).href);

let n = 0;
const only = process.argv[2];
const ok = (name, fn) => {
  if (only && !name.includes(only)) return;
  fn();
  n++;
  console.log('ok', name);
};

const caps = { tier: 'webgl2', compute: true, neighbours: false, timestamps: false, maxParticles: 40000 };
const gpu = { T, S, tier: 'webgl2', caps, renderer: { compute() {}, getDrawingBufferSize: (v) => v.set(1280, 800) }, render() {} };
const layers = createLayers(gpu, { seed: 1 });
const base = layers.ctx;
const depth = new T.DepthTexture(4, 4);

/** The composite's air, as the post layer makes it (no depth tap is built until a composite applies it). */
const airOf = () => createAir({ T, S, depthTex: null, near: 0.05, far: 400 });

/** A layer over a context whose chain has (or lacks) a depth texture, with the air the post layer would give it. */
function make(asked = null, hasDepth = true, kind = 'ground') {
  const ctx = Object.create(base);
  ctx.world = { kind };
  ctx.chainTextures = { depth: hasDepth ? depth : null };
  ctx.air = airOf();
  const layer = shaftsLayer(ctx, { asked });
  return { ctx, layer };
}
const camera = new T.PerspectiveCamera(55, 1.6, 0.05, 400);
camera.position.set(0, 2, 0);
camera.lookAt(0, 2, -10);
camera.updateMatrixWorld();
const frame = (o = {}) => ({ camera, dt: 0.1, budget: { wfx: true }, ...o });
const uniformsOf = (layer) => layer.state;

ok('the_pick_is_pure_and_seeded_and_about_the_share_of_visits_carry_shafts', () => {
  assert.deepEqual(pickAir(3.3, 'grid'), pickAir(3.3, 'grid'));
  assert.notDeepEqual(pickAir(3.3, 'grid'), pickAir(3.4, 'grid'));
  assert.notDeepEqual(pickAir(3.3, 'grid'), pickAir(3.3, 'data'));
  let on = 0;
  const total = 2000;
  const hazes = new Set();
  for (let i = 0; i < total; i++) {
    const p = pickAir(i * 1.37, WORLD_KINDS[i % WORLD_KINDS.length]);
    if (p.shafts) on++;
    assert.ok(p.x >= 0.22 && p.x <= 0.78 && p.count >= 3.5 && p.count <= 7 && p.decay >= 1.2 && p.decay <= 2.1);
    assert.ok(p.reach >= 60 && p.reach <= 130 && p.beam >= 0.16 && p.beam <= 0.26 && p.drift >= 0 && p.drift < 20);
    assert.ok(p.haze >= HAZE_VARY[0] && p.haze <= HAZE_VARY[1] && p.tint >= TINT[0] && p.tint <= TINT[1]);
    hazes.add(p.haze.toFixed(2));
  }
  assert.ok(Math.abs(on / total - SHAFT_SHARE) < 0.04, `share ${on / total}`);
  assert.ok(hazes.size > 40, 'the haze varies from visit to visit');
  assert.deepEqual(HAZE_VARY, [0.75, 1.3]);
  assert.deepEqual(TINT, [0.04, 0.09]);
});

ok('every_world_kind_has_its_haze_row_and_the_haze_never_hides_the_world', () => {
  assert.deepEqual(Object.keys(KINDS).sort(), [...WORLD_KINDS].sort());
  assert.ok(Object.isFrozen(KINDS));
  for (const kind of WORLD_KINDS) {
    const r = KINDS[kind];
    assert.ok(r.density > 0.001 && r.density < 0.03, `${kind} density`);
    assert.ok(r.cap > 0.2 && r.cap <= 0.5, `${kind} cap ${r.cap}: the far third of the picture stays the world's`);
    assert.ok(r.sky >= 0 && r.sky <= 0.35, `${kind} sky band`);
    assert.ok(['sun', 'top', 'far'].includes(r.light), `${kind} light`);
  }
  // the worlds with a sky put the light at the sun, the tunnel at its far end
  assert.deepEqual(WORLD_KINDS.filter((k) => KINDS[k].light === 'sun').sort(), ['ground', 'mirror', 'sky']);
  assert.equal(KINDS.tunnel.light, 'far');
  assert.ok(AIR.cap <= 0.5);
});

ok('space_has_no_haze_veil_only_shafts_and_a_land_worlds_own_fog_is_left_out_of_its_haze_with_no_sky_band_to_step_against', () => {
  // the nebula is space's air: a flat veil over the dome lifted the blacks and cut the stars' contrast
  assert.equal(KINDS.space.sky, 0);
  assert.equal(KINDS.space.band, 0);
  assert.equal(AIR.band, 5);
  for (const kind of WORLD_KINDS) {
    if (kind !== 'space') assert.equal(KINDS[kind].band, undefined, `${kind} keeps the horizon band`);
  }
  // the land worlds' sky already has its horizon and their land its fog: no band over the sky, and the fog's share is left out
  assert.deepEqual(WORLD_KINDS.filter((k) => KINDS[k].fog).sort(), ['ground', 'mirror']);
  for (const kind of ['ground', 'mirror']) assert.equal(KINDS[kind].sky, 0, `${kind}: no horizon step`);
  const { ctx, layer } = make('off', true, 'ground');
  ctx.env = { fogD: { value: 0.007 } };
  layer.build(1, false);
  layer.update(frame());
  assert.equal(ctx.air.uniforms.ownFog.value, 0.007, 'the ground world\'s own fog is handed to the haze');
  ctx.world.kind = 'grid';
  layer.build(1, false);
  layer.update(frame());
  assert.equal(ctx.air.uniforms.ownFog.value, 0, 'a world with no fog of its own leaves none out');
});

ok('the_air_is_in_the_composite_not_a_pass_over_the_finished_frame', () => {
  const at = ORDER.indexOf('shafts');
  assert.ok(at > ORDER.indexOf('atmosphere') && at < ORDER.indexOf('post'), ORDER.join());
  const real = layers.list.find((l) => l.name === 'shafts');
  const post = layers.list.find((l) => l.name === 'post');
  assert.equal(real.over, undefined, 'nothing is drawn over the chain\'s picture');
  assert.equal(real.object, null, 'no scene object');
  assert.ok(base.air && base.air === post.post.air, 'the post layer gives the layers the composite\'s air');
  assert.equal(typeof base.air.apply, 'function');
  // the composite's graph is built when it first renders (the browser case voidgarden_atmosphere `the_air_is_in_the_picture`
  // draws it): here, that the one read sits where the scene is read, before the bloom and the tone
  const src = readFileSync(new URL('tsl/post.js', WEB), 'utf8');
  const hook = src.indexOf('c.assign(air.apply(c, uvw))');
  assert.ok(hook > 0 && src.indexOf('at(b1, uvw)') > hook && src.indexOf('const toned = encode(tone(c))') > hook, 'air.apply sits after the scene read, before bloom and tone');
  assert.equal(src.split('air.apply(').length, 2, 'once, in compositeOf: every composite reads it');
});

ok('no_pass_is_made_without_the_scenes_depth_and_one_is_made_with_it_and_without_the_air_nothing_is_done', () => {
  const none = make('on', false);
  none.layer.build(5, false);
  none.layer.update(frame());
  assert.equal(none.layer.built, false);
  assert.equal(none.layer.state.made, 0);
  const some = make('on');
  some.layer.build(5, false);
  some.layer.update(frame());
  assert.equal(some.layer.built, true);
  assert.equal(some.layer.state.made, 1);
  const bare = Object.create(base);
  bare.world = { kind: 'ground' };
  bare.chainTextures = { depth };
  bare.air = undefined;
  const layer = shaftsLayer(bare, { asked: 'on' });
  layer.build(5, false);
  layer.update(frame());
  assert.equal(layer.built, false, 'no composite air: nothing is made');
});

ok('the_word_decides_the_pass_and_the_seed_picks_when_no_word_is_held', () => {
  for (const word of ['on', 'off']) {
    const { layer } = make(word);
    layer.build(9, false);
    layer.update(frame());
    assert.equal(layer.state.shafts, word === 'on', word);
    assert.equal(layer.built, word === 'on', `${word}: the pass exists only while shown`);
  }
  let seen = 0;
  for (let seed = 0; seed < 12; seed++) {
    const { layer } = make(null, true, 'grid');
    layer.build(seed, false);
    layer.update(frame());
    assert.equal(layer.state.shafts, pickAir(seed, 'grid').shafts, `seed ${seed}`);
    seen += layer.state.shafts ? 1 : 0;
  }
  assert.ok(seen > 2 && seen < 11, 'both occur over seeds');
});

ok('the_budget_sheds_the_shafts_pass_and_keeps_the_haze_and_gives_them_back', () => {
  const { ctx, layer } = make('on');
  layer.build(4, false);
  layer.update(frame());
  assert.equal(layer.state.shafts, true);
  const first = layer.state.made;
  layer.update(frame({ budget: { wfx: false } }));
  assert.equal(layer.built, false, 'the pass is let go');
  assert.equal(layer.state.shafts, false, 'the shafts are shed');
  assert.equal(ctx.air.uniforms.shaftOn.value, 0, 'the composite reads no target');
  assert.ok(ctx.air.uniforms.level.value > 0, 'the haze stays');
  layer.update(frame({ budget: { wfx: false } }));
  assert.equal(layer.state.made, first, 'nothing is made while the budget holds');
  layer.update(frame({ budget: { wfx: true } }));
  assert.equal(layer.state.shafts, true, 'the shafts come back with the budget');
  assert.equal(layer.state.made, first + 1);
});

ok('the_haze_keeps_its_level_across_a_budget_swap_and_the_pass_kept_between_visits_follows_the_world', () => {
  const { ctx, layer } = make('on');
  layer.build(1, false);
  layer.update(frame({ dt: IN_S }));
  assert.equal(ctx.air.uniforms.level.value, 1);
  layer.update(frame({ dt: 0.1, budget: { wfx: false } }));
  assert.equal(ctx.air.uniforms.level.value, 1, 'a shed does not drop the haze');
  layer.update(frame({ dt: 0.1, budget: { wfx: true } }));
  assert.equal(ctx.air.uniforms.level.value, 1, 'a regain does not restart its rise');
  const first = layer.state.made;
  ctx.world.kind = 'tunnel';
  layer.build(2, false);
  layer.update(frame({ dt: 0 }));
  assert.equal(layer.state.made, first, 'the same pass serves the next world');
  assert.equal(layer.state.kind, 'tunnel');
  assert.equal(ctx.air.uniforms.level.value, 0, 'a new visit rises again');
  assert.ok(Math.abs(ctx.air.uniforms.density.value - KINDS.tunnel.density * pickAir(2, 'tunnel').haze) < 1e-9, 'the visit\'s density');
  assert.equal(ctx.air.uniforms.cap.value, KINDS.tunnel.cap);
  layer.dispose();
  assert.equal(layer.built, false, 'disposed: freed');
  assert.equal(ctx.air.uniforms.level.value, 0, 'and the haze is off');
});

ok('the_haze_and_the_shafts_rise_over_IN_S_and_a_still_is_whole', () => {
  const { ctx, layer } = make('on');
  layer.build(2, false);
  layer.update(frame({ dt: 0 }));
  assert.equal(layer.state.k, 0);
  layer.update(frame({ dt: IN_S / 2 }));
  assert.ok(layer.state.k > 0.4 && layer.state.k < 0.6, `k ${layer.state.k}`);
  assert.ok(layer.state.shaftK > 0.4 && layer.state.shaftK < 0.6, `shaftK ${layer.state.shaftK}`);
  layer.update(frame({ dt: IN_S }));
  assert.equal(layer.state.k, 1);
  assert.equal(ctx.air.uniforms.shaftOn.value, 1);
  const still = make('on');
  still.layer.build(2, true);
  still.layer.update(frame({ dt: 0 }));
  assert.equal(still.layer.state.k, 1, 'a still is whole at once');
  assert.equal(still.ctx.air.uniforms.level.value, 1);
  assert.equal(still.ctx.air.uniforms.shaftOn.value, 1);
});

ok('the_light_is_at_the_sun_when_it_is_in_front_at_the_top_edge_when_not_and_at_the_far_end_in_the_tunnel', () => {
  const ground = make('on', true, 'ground');
  ground.ctx.env = { sunDir: { value: new T.Vector3(0, 0.1, -1).normalize() }, sunI: { value: 1 } };
  ground.layer.build(7, false);
  ground.layer.update(frame());
  assert.ok(Math.abs(ground.layer.state.lightX - 0.5) < 0.05, `sun ahead: x ${ground.layer.state.lightX}`);
  assert.ok(ground.layer.state.lightY > 0.3 && ground.layer.state.lightY < 0.5, `sun a little above the middle (y down): ${ground.layer.state.lightY}`);
  ground.ctx.env.sunDir.value.set(0, 0.1, 1).normalize();
  ground.layer.update(frame());
  assert.ok(ground.layer.state.lightY < 0, `sun behind: over the top edge, y ${ground.layer.state.lightY}`);
  assert.ok(Math.abs(ground.layer.state.lightX - pickAir(7, 'ground').x) < 1e-6, 'at the seed\'s x');
  const tunnel = make('on', true, 'tunnel');
  tunnel.layer.build(7, false);
  tunnel.layer.update(frame());
  assert.ok(Math.abs(tunnel.layer.state.lightX - 0.5) < 0.02 && Math.abs(tunnel.layer.state.lightY - 0.5) < 0.02, 'the far end is the vanishing point');
  const grid = make('on', true, 'grid');
  grid.layer.build(7, false);
  grid.layer.update(frame());
  assert.ok(grid.layer.state.lightY < 0, 'an abstract world: over the top edge');
});

ok('the_haze_is_the_palettes_dark_base_with_a_little_of_the_lit_pair_and_the_shafts_the_lit_pair_with_the_accent_a_touch', () => {
  const u = {
    colA: { value: new T.Color('#7fe0ff') }, colB: { value: new T.Color('#ff7a4d') },
    colAccent: { value: new T.Color('#ff3366') }, colBase: { value: new T.Color('#0b1a1f') },
  };
  const out = () => ({ haze: new T.Color(), shaft: new T.Color(), lit: new T.Color() });
  const none = roleColours(u, { tint: 0 }, out());
  assert.ok(Math.abs(none.haze.r - u.colBase.value.r) < 1e-9 && Math.abs(none.haze.b - u.colBase.value.b) < 1e-9, 'tint 0: the base itself');
  const full = roleColours(u, { tint: TINT[1] }, out());
  assert.ok(full.haze.b > u.colBase.value.b && full.haze.b < 0.4 * 0.5 + 0.1, 'the lit pair lifts it a little');
  // the accent is read, and at most a touch: moving it moves the haze and the shafts by far less than moving the pair does
  const moved = { ...u, colAccent: { value: new T.Color('#33ff66') } };
  const accent = roleColours(moved, { tint: TINT[1] }, out());
  const pair = roleColours({ ...u, colA: { value: new T.Color('#33ff66') } }, { tint: TINT[1] }, out());
  const dist = (a, b) => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);
  assert.ok(dist(accent.shaft, full.shaft) > 0, 'the accent is read');
  assert.ok(dist(accent.haze, full.haze) > 0, 'the haze reads it too');
  assert.ok(dist(accent.shaft, full.shaft) < dist(pair.shaft, full.shaft) * 0.5, 'a touch, not the colour');
  assert.equal(ACCENT_TOUCH, 0.15);
  // the colours are computed per frame into uniforms (nothing is computed per pixel from the roles)
  const { ctx, layer } = make('on');
  ctx.u = u;
  layer.build(3, false);
  layer.update(frame({ dt: 0 }));
  const want = roleColours(u, pickAir(3, 'ground'), out());
  assert.ok(Math.abs(ctx.air.uniforms.colour.value.r - want.haze.r) < 1e-9 && Math.abs(ctx.air.uniforms.colour.value.b - want.haze.b) < 1e-9, 'the haze colour uniform');
  // a block with no accent falls back to the pair
  const bare = roleColours({ colA: u.colA, colB: u.colB }, { tint: 0.14 }, out());
  assert.ok(Number.isFinite(bare.haze.r) && Number.isFinite(bare.shaft.g));
});

ok('the_haze_and_the_shafts_follow_the_scenes_fade_so_a_black_picture_is_black', () => {
  // the composite adds them after the materials took the fade: at a track change's black, and in the renderer's measure
  // (tier-probe.js draws at a fade of 0), they were the one thing left on the screen
  const at = (fade) => {
    const { ctx, layer } = make('on');
    ctx.u = { ...base.u, colBase: { value: new T.Color('#0b1a1f') }, fade: { value: fade } };
    layer.build(3, false);
    layer.update(frame());
    const { shaft } = roleColours(ctx.u, pickAir(3, 'ground'), { haze: new T.Color(), shaft: new T.Color(), lit: new T.Color() });
    return { haze: ctx.air.uniforms.colour.value.toArray(), shaft: shaft.toArray() };
  };
  const whole = at(1);
  const half = at(0.5);
  const black = at(0);
  for (const part of ['haze', 'shaft']) {
    assert.ok(Math.max(...whole[part]) > 0.005, `${part}: the case sees a colour`);
    whole[part].forEach((v, i) => assert.ok(Math.abs(half[part][i] - v / 2) < 1e-9, `${part} at half the fade`));
    assert.deepEqual(black[part], [0, 0, 0], `${part} at a fade of 0`);
  }
});

ok('the_shafts_and_haze_words_are_known_and_a_bad_one_is_not', () => {
  assert.equal(debugOf('?vg-debug=shafts:on').shafts, 'on');
  assert.equal(debugOf('?vg-debug=shafts:off').shafts, 'off');
  assert.equal(debugOf('?vg-debug=shafts:on').unknown.length, 0);
  assert.deepEqual(debugOf('?vg-debug=shafts:maybe').unknown, ['shafts:maybe']);
  assert.equal(debugOf('?vg-debug=atmo:storm').shafts, null);
  assert.equal(debugOf('?vg-debug=haze:off').haze, 'off');
  assert.equal(debugOf('?vg-debug=haze:off').unknown.length, 0);
  assert.deepEqual(debugOf('?vg-debug=haze:thick').unknown, ['haze:thick']);
  assert.equal(debugOf('?vg-debug=shafts:on').haze, null);
});

ok('haze_off_keeps_the_haze_away_and_a_hidden_layer_leaves_none', () => {
  const ctx = Object.create(base);
  ctx.world = { kind: 'grid' };
  ctx.chainTextures = { depth };
  ctx.air = airOf();
  const layer = shaftsLayer(ctx, { asked: 'off', hazeAsked: 'off' });
  layer.build(1, false);
  layer.update(frame({ dt: IN_S }));
  assert.equal(ctx.air.uniforms.level.value, 0);
  layer.forceHaze(null);
  layer.update(frame({ dt: 0 }));
  assert.equal(ctx.air.uniforms.level.value, 1);
  layer.hide();
  assert.equal(ctx.air.uniforms.level.value, 0, 'a hidden layer: no haze');
  layer.update(frame({ dt: 0 }));
  assert.equal(ctx.air.uniforms.level.value, 1, 'and back when it shows');
});

ok('the_shafts_drift_follows_the_frames_motion_level_calm_slower_still_and_reduced_motion_not_at_all', () => {
  const run = (u, vj) => {
    const { layer } = make('on');
    layer.build(3, false);
    layer.update(frame({ dt: 0 }));
    const before = layer.state.phase;
    for (let i = 0; i < 10; i++) layer.update(frame({ dt: 0.5, u, vj }));
    return layer.state.phase - before;
  };
  const full = run({ light: 1 });
  assert.ok(Math.abs(full - 5 * DRIFT.rate) < 1e-9, `full ${full}`);
  assert.ok(Math.abs(run({ light: 0.5 }) - full * 0.5) < 1e-9, 'Calm: half');
  assert.equal(run({ light: 0 }), 0, 'Still and reduced motion under a kept Full: none');
  assert.ok(Math.abs(run({ light: 1 }, { level: 0.5 }) - full * 0.5) < 1e-9, 'the VJ\'s level too');
  const still = make('on');
  still.layer.build(3, true);
  for (let i = 0; i < 5; i++) still.layer.update(frame({ dt: 0.5 }));
  assert.equal(still.layer.state.phase, 0, 'a still keeps the seeded phase');
});

ok('an_update_allocates_nothing_it_reads_the_cameras_place_through_scratch_vectors', () => {
  const { layer } = make('on', true, 'ground');
  layer.build(3, false);
  layer.update(frame());
  const f = frame();
  // the heap after the engine has warmed the update up: the smallest growth of four runs (a collection may fall in
  // one, as in voidgarden-atmosphere.mjs)
  for (let i = 0; i < 3000; i++) layer.update(f);
  let least = Infinity;
  for (let run = 0; run < 4; run++) {
    const before = process.memoryUsage().heapUsed;
    for (let i = 0; i < 4000; i++) layer.update(f);
    least = Math.min(least, process.memoryUsage().heapUsed - before);
  }
  assert.ok(least < 0.8e6, `4000 updates grew the heap by ${(least / 1e6).toFixed(2)} MB`);
});

/** A layer over a context of its own (its own air, its own atmosphere record and a renderer that counts the draws). */
function drawn(asked = null, kind = 'ground') {
  const ctx = Object.create(base);
  ctx.world = { kind };
  ctx.chainTextures = { depth };
  ctx.air = airOf();
  const seen = [];
  ctx.atmo = { wfx: true, prepare: (k, s) => { seen.push([k, s]); return null; } };
  const draws = [];
  const targets = [];
  ctx.gpu = {
    renderer: {
      getDrawingBufferSize: (v) => v.set(1280, 800),
      getRenderTarget: () => null,
      setRenderTarget: (t) => targets.push(t),
      render: (mesh) => draws.push(mesh.material.name),
    },
  };
  const layer = shaftsLayer(ctx, { asked });
  return { ctx, layer, draws, targets, seen };
}

/** A seed of `kind` whose pick wants the shafts (`on` true) or not. */
const seedWith = (kind, on, from = 0) => {
  for (let s = from; s < from + 500; s++) if (pickAir(s, kind).shafts === on) return s;
  throw new Error('no seed');
};

ok('the_shafts_pass_is_drawn_by_the_chain_into_a_half_size_target_only_while_shown', () => {
  const { ctx, layer, draws, targets } = drawn('on');
  assert.equal(ctx.air.draw, null, 'no pass, no draw');
  layer.build(3, false);
  layer.update(frame());
  assert.equal(typeof ctx.air.draw, 'function', 'the chain calls this after the scene\'s pass');
  assert.equal(draws.length, 0, 'the layer draws nothing itself');
  ctx.air.draw();
  assert.deepEqual(draws, ['vg-air-shafts']);
  assert.equal(ctx.air.target.width, 640, 'half the canvas');
  assert.equal(ctx.air.target.height, 400);
  assert.equal(targets.at(-1), ctx.air.target);
  // the budget lets the pass go: nothing is drawn and the target is a pixel
  layer.update(frame({ budget: { wfx: false } }));
  assert.equal(ctx.air.draw, null);
  assert.equal(ctx.air.target.width, 1, 'the target is held at a pixel while no shafts show');
  assert.equal(ctx.air.uniforms.shaftOn.value, 0);
});

ok('the_next_visits_pass_is_made_ahead_when_the_world_runtime_asks_for_the_next_world_so_the_take_only_swaps', () => {
  const { ctx, layer, seen } = drawn(null, 'grid');
  const now = seedWith('grid', false);
  const next = seedWith('data', true);
  layer.build(now, false);
  layer.update(frame());
  assert.equal(layer.built, false, 'a visit with no shafts has no pass');
  assert.equal(layer.state.made, 0);
  // the world runtime makes the next world ahead through the atmosphere's record (worlds/index.js `prepare`)
  assert.equal(ctx.atmo.prepare('data', next, frame()), null, 'the record answers as before');
  assert.deepEqual(seen, [['data', next]], 'the atmosphere still makes its own ahead');
  assert.equal(layer.state.ahead, true);
  layer.update(frame());
  assert.equal(layer.state.made, 1, 'the pass is made ahead');
  assert.equal(layer.state.warmed, 1, 'and compiled (no draw is made for it)');
  assert.equal(ctx.air.uniforms.shaftOn.value, 0, 'not shown for this visit');
  // the switch: the build of the next world takes the made pass; nothing is made on its frames
  ctx.world.kind = 'data';
  layer.build(next, false);
  layer.update(frame());
  layer.update(frame());
  assert.equal(layer.state.made, 1, 'nothing made at the take');
  assert.equal(layer.state.warmed, 1, 'nothing warmed at the take');
  assert.equal(layer.state.shafts, true);
  assert.equal(layer.state.ahead, null);
});

ok('a_prepare_that_wants_the_pass_on_show_makes_nothing_more_the_one_neither_wants_goes_and_the_budget_never_makes_shafts_ahead', () => {
  const { ctx, layer } = drawn(null, 'grid');
  layer.build(seedWith('grid', true), false);
  layer.update(frame());
  ctx.atmo.prepare('data', seedWith('data', true), frame());
  layer.update(frame());
  assert.equal(layer.state.made, 1);
  // the next visit wants none, and this one is over: the pass goes at the take
  ctx.atmo.prepare('data', seedWith('data', false), frame());
  ctx.world.kind = 'data';
  layer.build(seedWith('data', false), false);
  layer.update(frame());
  assert.equal(layer.built, false, 'a pass neither visit wants is let go');
  const shed = drawn(null, 'grid');
  shed.layer.build(seedWith('grid', false), false);
  shed.layer.update(frame({ budget: { wfx: false } }));
  shed.ctx.atmo.prepare('data', seedWith('data', true), frame());
  shed.layer.update(frame({ budget: { wfx: false } }));
  assert.equal(shed.layer.state.made, 0, 'no shafts made ahead while the budget has given them up');
});

console.log(`${n} cases`);
