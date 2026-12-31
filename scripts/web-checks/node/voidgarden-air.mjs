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
import { bareGpu } from './fixtures/bare-gpu.mjs';
import { quiet } from './fixtures/stand-ins.mjs';
import { read, words } from './fixtures/tsl-numbers.mjs';
import { cases, n } from './tally.mjs';

const WEB = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url);
const T = await import(new URL('vendor/three.webgpu.js', WEB).href);
const S = await import(new URL('vendor/three.tsl.js', WEB).href);
const { createLayers, ORDER } = await import(new URL('layers.js', WEB).href);
const {
  ACCENT_TOUCH, HAZE_VARY, IN_S, KINDS, SHAFT_SHARE, TINT, pickAir, roleColours, shaftsLayer,
} = await import(new URL('layers/shafts.js', WEB).href);
const {
  AIR, DRIFT, OPEN, RAY, createAir, lightOpen, pathOpen,
} = await import(new URL('tsl/shafts.js', WEB).href);
const { createAirFlash, tellAnswer } = await import(new URL('proto/lights-answer.js', WEB).href);

const { ok } = cases(process.argv[2]);

const gpu = bareGpu(T, S, 'webgl2');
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
  assert.equal(run({ light: 0 }), 0, 'Still under a kept Full: none');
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

ok('the_target_keeps_its_size_while_a_compile_runs_and_takes_the_last_one_asked_for_after_it', () => {
  const air = airOf();
  let freed = 0;
  air.target.addEventListener('dispose', () => freed++);
  air.size(640, 400);
  freed = 0;
  air.hold(true);
  air.size(1, 1);
  air.size(320, 200);
  assert.deepEqual([air.target.width, air.target.height, freed], [640, 400, 0], 'the texture a pipeline is made for is not freed');
  air.hold(false);
  assert.deepEqual([air.target.width, air.target.height], [320, 200]);
  air.hold(true);
  air.hold(false);
  air.size(320, 200);
  assert.deepEqual([air.target.width, freed], [320, 1], 'the same size frees nothing');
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

// ---- what stands before the light stops the shafts: the shader's own rule (tsl/shafts.js `lightOpen`, `pathOpen`) run on numbers,
// over depth pictures made up here (`depthAt(x, y)`: uv, y down, the eye distance; off the screen it is not asked for)
const NUM = {
  add: (a, b) => a + b, sub: (a, b) => a - b, mul: (a, b) => a * b, div: (a, b) => a / b, min: Math.min, max: Math.max,
  smoothstep: (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); },
};
const FAR = 400;
const SKY = 399.7;
const CLEAR_SUN = { x: FAR * RAY.sky[0], y: FAR * RAY.sky[1], z: 1 };
/** The open share of the pixel (x, y) under `light` in the depth picture `scene`: the mean over the starts of the reads (what the
 * composite's smoothing gives), the near end of the reach left out as the shader's own factor. */
function share(scene, light, x, y, { clear = CLEAR_SUN, reach = 90, aspect = 1.6, taps = RAY.taps } = {}) {
  const depthAt = (px, py) => (Math.abs(px - 0.5) > 0.5 || Math.abs(py - 0.5) > 0.5 ? FAR * 5 : scene(px, py));
  const lit = lightOpen(NUM, depthAt, light, aspect, clear);
  let sum = 0;
  for (let i = 0; i < 16; i++) sum += pathOpen(NUM, depthAt, { x, y }, light, scene(x, y), lit, clear, reach, (i + 0.5) / 16, taps);
  return sum / 16;
}
/** Level ground under a camera 6 units up (the horizon at mid-height), sky above it. */
const ground = (x, y) => (y > 0.5 ? Math.min(SKY, 6 / ((y - 0.5) * 1.04)) : SKY);
/** The ground with a wall `z` away over the columns `from` to `to`, its top at `top` and its foot on the ground. */
const wall = (z, from, to, top, under = ground) => (x, y) => (x > from && x < to && y > top ? Math.min(z, under(x, y)) : under(x, y));

ok('under_an_open_sky_the_whole_picture_keeps_its_shafts_the_ground_too', () => {
  const sun = { x: 0.6, y: 0.4 };
  for (const [x, y] of [[0.1, 0.1], [0.9, 0.05], [0.6, 0.2], [0.2, 0.45], [0.5, 0.6], [0.7, 0.8], [0.1, 0.95]]) {
    const s = share(ground, sun, x, y);
    assert.ok(s > 0.97, `(${x}, ${y}): ${s.toFixed(3)}`);
  }
});

ok('a_light_behind_a_mountain_gives_none_in_front_of_it_and_none_on_the_ground_below_and_the_shafts_start_at_the_ridge', () => {
  // a mountain 150 units away, the sun 0.08 of the height under its ridge
  const scene = wall(150, 0.35, 0.85, 0.3);
  const sun = { x: 0.6, y: 0.38 };
  for (const [x, y] of [[0.6, 0.33], [0.5, 0.42], [0.75, 0.4], [0.6, 0.6], [0.45, 0.8], [0.8, 0.95], [0.1, 0.9]]) {
    const s = share(scene, sun, x, y);
    assert.ok(s < 0.01, `(${x}, ${y}) in front or below: ${s.toFixed(3)}`);
  }
  const up = [0.29, 0.25, 0.2, 0.1, 0.02].map((y) => share(scene, sun, 0.6, y));
  assert.ok(up[0] < 0.2, `just over the ridge they begin: ${up[0].toFixed(3)}`);
  for (let i = 1; i < up.length; i++) assert.ok(up[i] > up[i - 1], `and rise away from it: ${up.map((v) => v.toFixed(2))}`);
  assert.ok(up.at(-1) > 0.6, `high over it they are there: ${up.at(-1).toFixed(3)}`);
});

ok('a_far_range_past_a_nearer_hill_gets_the_suns_light_only_where_sky_lies_on_the_way', () => {
  // a hill 60 units away before a range 250 away, the sun lower than both skylines: it stands behind the range too
  const range = wall(250, 0, 1, 0.38);
  const both = wall(60, 0.3, 0.9, 0.46, range);
  const low = { x: 0.6, y: 0.52 };
  for (const [x, y] of [[0.6, 0.42], [0.4, 0.4], [0.2, 0.45], [0.95, 0.44]]) {
    const s = share(both, low, x, y);
    assert.ok(s < 0.01, `(${x}, ${y}) on the range: ${s.toFixed(3)}`);
  }
  assert.ok(share(both, low, 0.6, 0.1) > 0.3, 'the sky over the range keeps some');
  // a tower alone before a sun that stands over the range: the sky beside the tower lights the air before the range
  const tower = wall(40, 0.5, 0.7, 0.05, range);
  assert.ok(share(tower, { x: 0.6, y: 0.2 }, 0.2, 0.42) > 0.3, 'the range beside a tower');
});

ok('a_gap_lets_a_ray_through_and_its_sides_do_not', () => {
  // two towers 40 units away with a gap about the sun's column, over the whole height
  const scene = wall(40, 0.2, 0.56, 0, wall(40, 0.64, 1.01, 0));
  const sun = { x: 0.6, y: 0.4 };
  const through = share(scene, sun, 0.6, 0.05);
  const beside = share(scene, sun, 0.4, 0.1);
  assert.ok(through > 0.9, `through the gap: ${through.toFixed(3)}`);
  assert.ok(beside < through * 0.5, `on the tower beside it: ${beside.toFixed(3)}`);
  // past a tower that leaves the sun covered, the sky on its far side is lit less the more of the way the tower takes
  const covered = wall(40, 0.5, 0.75, 0);
  const near = share(covered, sun, 0.45, 0.4);
  const away = share(covered, sun, 0.05, 0.4);
  assert.ok(away > near && away > 0.6, `beside a covered sun: ${near.toFixed(2)} near the tower, ${away.toFixed(2)} away from it`);
});

ok('the_light_goes_smoothly_as_a_ridge_rises_over_it_and_a_thin_thing_before_it_does_not_put_the_fan_out', () => {
  const sun = { x: 0.6, y: 0.38 };
  // the ridge climbs a two-hundredth of the height at a time: no step of the ground's light is a jump
  let last = 1;
  for (let top = 0.5; top >= 0.28; top -= 0.005) {
    const s = share(wall(150, 0, 1.01, top), sun, 0.5, 0.8);
    assert.ok(s <= last + 1e-6 && last - s < 0.2, `ridge at ${top.toFixed(2)}: ${last.toFixed(3)} to ${s.toFixed(3)}`);
    last = s;
  }
  assert.ok(last < 0.01);
  // a trunk and a bird before the sun
  const trunk = share(wall(30, 0.594, 0.606, 0.1), sun, 0.2, 0.2);
  assert.ok(trunk > 0.8, `a trunk before the sun: ${trunk.toFixed(3)}`);
});

ok('a_light_off_the_screens_edge_or_at_the_tunnels_far_end_keeps_its_shafts', () => {
  // the abstract worlds: a surface past the reach's own range is no cover, a tower near by is
  const clear = { x: 90 * OPEN.from, y: 90 * OPEN.to, z: 0 };
  const top = { x: 0.4, y: -0.14 };
  for (const [x, y] of [[0.1, 0.2], [0.7, 0.45], [0.5, 0.55]]) assert.ok(share(ground, top, x, y, { clear }) > 0.95, `over the edge (${x}, ${y})`);
  // the sea's surface, hung 12 units over the camera, is what the light comes through
  const sea = (x, y) => (y < 0.5 ? Math.min(120, 12 / Math.max(1e-3, (0.5 - y) * 1.04)) : Math.min(120, 6 / ((y - 0.5) * 1.04)));
  for (const [x, y] of [[0.2, 0.3], [0.5, 0.45], [0.7, 0.55]]) {
    const s = share(sea, top, x, y, { clear });
    assert.ok(s > 0.6, `under the sea's surface (${x}, ${y}): ${s.toFixed(3)}`);
  }
  const past = share((x, y) => (x > 0.3 && x < 0.5 && y > 0.05 && y < 0.3 ? 5 : ground(x, y)), top, 0.4, 0.6, { clear });
  assert.ok(past > 0.5 && past < 0.75, `past a thing close by that hangs over a third of the way: ${past.toFixed(3)}`);
  // a straight round tunnel: its wall is 6 / r away at r from the far end
  const tube = (x, y) => Math.min(300, 3 / Math.max(1e-3, Math.hypot((x - 0.5) * 1.6, y - 0.5)));
  for (const [x, y] of [[0.5, 0.42], [0.6, 0.5], [0.55, 0.58]]) {
    const s = share(tube, { x: 0.5, y: 0.5 }, x, y, { clear: { ...clear, z: 1 } });
    assert.ok(s > 0.95, `tunnel (${x}, ${y}): ${s.toFixed(3)}`);
  }
});

ok('only_the_sky_lies_behind_the_sun_and_what_is_past_the_near_range_covers_no_other_light', () => {
  const clearOf = (kind, dir) => {
    // the pass's own uniform, caught as it is made: the one that starts at the sky's range
    let got = null;
    const ctx = Object.create(base);
    ctx.S = { ...S, uniform: (v) => { const u = S.uniform(v); if (v instanceof T.Vector3 && v.x > 100) got = u; return u; } };
    ctx.world = { kind };
    ctx.chainTextures = { depth };
    ctx.air = airOf();
    ctx.env = { sunDir: { value: dir }, sunI: { value: 1 } };
    const layer = shaftsLayer(ctx, { asked: 'on' });
    layer.build(7, false);
    layer.update(frame());
    return { at: got.value, sun: layer.state.atSun };
  };
  const ahead = new T.Vector3(0, 0.1, -1).normalize();
  const back = new T.Vector3(0, 0.1, 1).normalize();
  const reach = (kind) => pickAir(7, kind).reach;
  for (const kind of WORLD_KINDS) {
    const { at, sun } = clearOf(kind, ahead);
    if (KINDS[kind].light === 'sun') {
      assert.equal(sun, true, kind);
      assert.ok(at.x > 370 && at.y < 399 && at.x < at.y, `${kind}: the sky alone (${at.x}, ${at.y})`);
      const over = clearOf(kind, back);
      assert.equal(over.sun, false, `${kind}: the sun behind the camera`);
      assert.ok(Math.abs(over.at.y - reach(kind) * OPEN.to) < 1e-9 && over.at.z === 0, `${kind}: then the light is overhead`);
    } else {
      assert.equal(sun, false, kind);
      assert.ok(Math.abs(at.x - reach(kind) * OPEN.from) < 1e-9 && Math.abs(at.y - reach(kind) * OPEN.to) < 1e-9, `${kind}: (${at.x}, ${at.y})`);
      assert.equal(at.z, KINDS[kind].light === 'far' ? 1 : 0, `${kind}: ahead or overhead`);
    }
  }
});

ok('what_a_lens_reads_of_the_scene_has_the_air_the_picture_has_there', () => {
  // the shader's own text on plain numbers: `over`, a lens's read, against `apply`, the picture's, at one place after another
  let r = 7;
  const rnd = (a = 0, b = 1) => { r = (r * 16807) % 2147483647; return a + (b - a) * (r / 2147483647); };
  const { vec2, vec3, float } = words;
  const [near, far] = [0.05, 400];
  const did = { haze: 0, sky: 0, flash: 0, shafts: 0 };
  let worst = 0;
  for (let i = 0; i < 3000; i++) {
    const at = vec2(rnd(), rnd());
    const turn = rnd(-Math.PI, Math.PI);
    const z = rnd(1, 390);
    const isSky = i % 6 === 0;
    const beams = vec3(rnd(0, 0.3), rnd(0, 0.3), rnd(0, 0.3));
    // (the picture's own air reads the camera's turn when it is made: these are made turned; the depth and the beams differ from place to place)
    const Turned = class extends T.Vector3 { constructor(x, y, a) { super(x, y, a); if (a === 1.6) this.set(Math.cos(turn), Math.sin(turn), a); } };
    const airAt = (screenUV) => createAir({
      T: new Proxy(T, { get: (t, k) => (k === 'Vector3' ? Turned : t[k]) }),
      S: new Proxy({ ...words, screenUV, texture: (_, p) => ({ level: () => ({ rgb: beams.mul(p.x.add(p.y)) }) }) }, { get: (o, k) => (k in o ? o[k] : quiet()) }),
      depthTex: { sample: (p) => ({ level: () => ({ x: float(isSky ? 1 : (far - (near * far) / (1 + (z - 1) * read(p)[0])) / (far - near)) }) }) },
      near, far,
    });
    // the picture's pixel lies at the place, the lens's somewhere else
    const airs = [airAt(at), airAt(vec2(rnd(), rnd()))];
    const c = vec3(rnd(0, 0.5), rnd(0, 0.5), rnd(0, 0.5));
    assert.deepEqual(read(airs[1].over(c, at)), read(c), 'no air, no change');
    const level = rnd() < 0.7 ? rnd() : 0;
    const flashOn = Math.floor(rnd(0, 3));
    const shaftOn = rnd() < 0.5 ? 1 : 0;
    const is = { level, flashOn, shaftOn, colour: { x: rnd(), y: rnd(), z: rnd() }, density: rnd(0.001, 0.05), cap: rnd(), sky: rnd(), band: rnd(0, 8), horizon: rnd(0.2, 0.8), ownFog: rnd(0, 0.01) };
    const flashes = [0, 1].map(() => [[rnd(), rnd(), rnd(1, 12), 1.6], [rnd(), rnd(), rnd(), 0]]);
    for (const { uniforms: u } of airs) {
      for (const [k, v] of Object.entries(is)) u[k].value = v;
      flashes.forEach(([p, light], k) => { u.flashAt.array[k].set(...p); u.flashC.array[k].set(...light); });
    }
    const [a, b] = [read(airs[0].apply(c, at)), read(airs[1].over(c, at))];
    a.forEach((v, k) => { worst = Math.max(worst, Math.abs(v - b[k])); });
    if (level > 0) did[isSky ? 'sky' : 'haze']++;
    if (flashOn > 0) did.flash++;
    if (shaftOn > 0) did.shafts++;
  }
  assert.ok(worst < 1e-9, `apart by ${worst}`);
  assert.ok(Object.values(did).every((x) => x > 200), JSON.stringify(did));
  // and a lens reads the scene for its colour in no other way (a brightness that decides something is not a colour)
  for (const f of ['tsl/lens.js', 'tsl/lens-looks.js', 'tsl/lens-print.js', 'tsl/lens-mosaic.js', 'tsl/lens-panes.js']) {
    const src = readFileSync(new URL(f, WEB), 'utf8');
    assert.ok(!/(?<!lum\()\bat\((sceneTex|prevTex)/.test(src), `${f} reads the bare scene`);
  }
  const post = readFileSync(new URL('tsl/post.js', WEB), 'utf8');
  assert.match(post, /now: read\('shownAt', \[\], \(\[p\]\) => encode\(tone\(air\.over\(at\(sceneTex, p\)\.rgb, p\)/);
  assert.match(post, /const c = air\.over\(at\(prevTex, p\)\.rgb, p\)/, 'the picture before it too');
  assert.match(post, /const compositeOf = \(lean, plan = null\) => S\.Fn\(\(\) => \{\s*const reads = readsOf\(\);/, 'each program with functions of its own');
});

// a lens reads every slot of the flashes, used or not: a value that is no number would stay there and spoil it
ok('a_light_whose_colour_is_no_number_never_reaches_the_haze', () => {
  const { uniforms: u } = createAirFlash(S, T);
  const ctx = { T, camera: new T.PerspectiveCamera(), air: { uniforms: u } };
  const at = [0, 0, -5];
  tellAnswer(ctx, [{ p: at, c: [NaN, 1, 1] }, { p: at, c: [1, Infinity, 1] }, { p: at, c: [0.5, 1, 0.25] }]);
  assert.equal(u.flashOn.value, 1, 'only the light that has a colour');
  for (const c of u.flashC.array) assert.ok(c.toArray().every(Number.isFinite), c.toArray().join(' '));
});

console.log(`${n} cases`);
