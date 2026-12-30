// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness for the neon rain night and the blacklight atmospheres (themes/voidgarden/layers/atmo/neonrain.js,
// blacklight.js, tsl/atmo/*.js), on the real three.js and the real atmosphere layer (a WebGL2-shaped context with no
// GPU): the modules' shape, the made-ahead path of each kind (the prepare is made and the build adopts it; a dropped
// prepare frees only its own objects, counted per owner; a still never adopts), the beat events (nothing pulses in
// silence or at Motion Still), the centre piece's halo taken from the `ctx.hero` record, and the body written with the
// effects shed. Run: node voidgarden-atmosphere-night.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ATMOS, FITS } from '../../../bins/svolderd/web/themes/voidgarden/layers/atmosphere-kinds.js';
import { KINDS, atmosphereLayer } from '../../../bins/svolderd/web/themes/voidgarden/layers/atmosphere.js';
import { createNeonRain, sharesOf } from '../../../bins/svolderd/web/themes/voidgarden/layers/atmo/neonrain.js';
import { composeHook, noirTint, noirTone } from '../../../bins/svolderd/web/themes/voidgarden/tsl/atmosphere.js';
import {
  APART, GLOW, ROLES, createBlacklight, haloSizeOf, inksOf,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/atmo/blacklight.js';
import { HEX, hexesOf, hueGap, oklchOf } from '../../../bins/svolderd/web/themes/voidgarden/palette.js';
import { bareGpu } from './fixtures/bare-gpu.mjs';
import { cases, n } from './tally.mjs';

const WEB = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url);
const T = await import(new URL('vendor/three.webgpu.js', WEB).href);
const S = await import(new URL('vendor/three.tsl.js', WEB).href);
const { sceneColours } = await import(new URL('palette.js', WEB).href);
const { createLayers } = await import(new URL('layers.js', WEB).href);
const { createRig } = await import(new URL('motion.js', WEB).href);

const { ok } = cases(process.argv[2]);

const gpu = bareGpu(T, S, 'webgl2');
const layers = createLayers(gpu, { seed: 1 });
const base = layers.ctx;

/** The flight's own camera: the layers read all of it. */
const FLIGHT = createRig({ seed: 1 }).cam;
const FRAME = (o = {}) => ({
  t: 3, dt: 0.05, u: { light: 1, loud: 0.5 }, director: { groove: { energy: 0.6 }, sections: 1, bpm: 120 }, events: [],
  looping: true, budget: { wfx: true }, cam: { ...FLIGHT, x: 0, y: 5, z: 0, lookX: 0, lookY: 4, lookZ: -10 }, ...o,
});
const BEAT = [{ type: 'beat', beat: 1, bpm: 120 }];

/** A stage context over the real one with its own atmosphere record (what a build made ahead is given). */
function stage(held = null, over = {}) {
  const s = Object.create(base);
  const scratch = base.atmo.scratch();
  scratch.held = held;
  Object.assign(scratch, over);
  s.atmo = scratch;
  return s;
}

/** Count each owner's dispose calls: a spy on a geometry, material and render object. */
function spy(o, counts, owner) {
  for (const r of [o.geometry, o.material, o]) {
    const was = r.dispose?.bind(r);
    r.dispose = () => { counts.set(owner, (counts.get(owner) ?? 0) + 1); was?.(); };
  }
}

ok('the_two_kinds_are_modules_in_the_table_and_every_world_that_fits_them_is_in_the_fits', () => {
  assert.equal(typeof KINDS.neonrain, 'function');
  assert.equal(typeof KINDS.blacklight, 'function');
  assert.ok(Object.isFrozen(KINDS));
  for (const name of ['neonrain', 'blacklight']) {
    assert.ok(ATMOS.includes(name));
    const m = KINDS[name]();
    assert.equal(m.name, name);
    for (const key of ['build', 'update', 'dispose']) assert.equal(typeof m[key], 'function', `${name}.${key}`);
    assert.equal(typeof m.extras, 'boolean');
    assert.notEqual(KINDS[name](), m, 'a factory makes a module each time');
  }
  for (const world of ['ground', 'grid', 'data', 'mirror']) assert.ok(FITS[world].includes('neonrain'), world);
  for (const world of ['sky', 'space', 'underwater', 'tunnel']) assert.ok(!FITS[world].includes('neonrain'), world);
  for (const world of Object.keys(FITS)) assert.ok(FITS[world].includes('blacklight'), world);
  assert.ok(createNeonRain().name === 'neonrain' && createBlacklight().name === 'blacklight');
});

ok('the_neon_shares_are_seeded_and_sum_to_one', () => {
  const a = sharesOf(3.3);
  assert.deepEqual(sharesOf(3.3), a, 'the same seed, the same shares');
  assert.notDeepEqual(sharesOf(3.4), a);
  for (let s = 0; s < 200; s++) {
    const w = sharesOf(s * 1.7);
    assert.ok(Math.abs(w[0] + w[1] + w[2] - 1) < 1e-9);
    for (const x of w) assert.ok(x > 0.05 && x < 0.7);
  }
});

const OTHER = { neonrain: 'blacklight', blacklight: 'neonrain' };
const SIZE = { neonrain: 2, blacklight: 1 };

// the real atmosphere layer of the real context (`ctx.atmo.prepare` is the record the world runtime reads)
const real = layers.list.find((l) => l.name === 'atmosphere');
const onWorld = (kind) => { base.world.kind = kind; };
const clear = () => { real.force('none'); onWorld('ground'); real.build(1); real.force(null); base.hero = null; };
const framed = (o = {}) => FRAME({ ...o });

for (const name of ['neonrain', 'blacklight']) {
  ok(`${name}_made_ahead_through_the_real_record_is_adopted_by_the_build_of_its_visit`, () => {
    clear();
    real.force(OTHER[name]);
    onWorld('grid');
    real.build(11);
    real.update(framed());
    assert.equal(base.atmo.name, OTHER[name], 'the visit on show is the other kind');
    real.force(name);
    assert.equal(typeof base.atmo.prepare, 'function', 'the record the world runtime reads has `prepare`');
    const rec = base.atmo.prepare('data', 12, framed());
    assert.equal(rec.name, name);
    const made = [...rec.root.children];
    assert.equal(made.length, SIZE[name], 'its objects are in its own group');
    assert.equal(base.atmo.root.children.length, SIZE[OTHER[name]], 'the live scene holds only the live module\'s');
    onWorld('data');
    real.build(12);
    assert.equal(base.atmo.name, name);
    assert.deepEqual([...base.atmo.root.children], made, 'the take moves the very objects made ahead: nothing is built again');
    assert.deepEqual(rec.release(), [], 'the adopted module frees nothing through the old record');
    for (const m of made) assert.ok(m.name.startsWith(`atmo:${name}:`), `${m.name} is named for its kind and part`);
    clear();
  });

  ok(`${name}_dropped_prepare_through_the_real_record_frees_only_its_own_objects_each_owner_counted`, () => {
    clear();
    real.force(OTHER[name]);
    onWorld('grid');
    real.build(21);
    real.update(framed());
    real.force(name);
    const counts = new Map();
    const liveMeshes = [...base.atmo.root.children];
    liveMeshes.forEach((m) => spy(m, counts, 'live'));
    const rec = base.atmo.prepare('data', 22, framed());
    const ownMeshes = [...rec.root.children];
    ownMeshes.forEach((m) => spy(m, counts, 'prepared'));
    const held = rec.release();
    assert.equal(counts.get('live') ?? 0, 0, 'the live atmosphere is untouched');
    assert.equal(counts.get('prepared') ?? 0, 0, 'its own are handed back for a late free, not freed at once');
    assert.equal(held.length, ownMeshes.length * 3, 'a geometry, a material and a render object each');
    for (const m of ownMeshes) for (const r of [m.geometry, m.material, m]) assert.ok(held.includes(r), 'every one of its own');
    for (const m of liveMeshes) for (const r of [m.geometry, m.material, m]) assert.ok(!held.includes(r), 'none of the live');
    assert.equal(rec.root.children.length, 0, 'out of its group');
    onWorld('data');
    real.force(OTHER[name]);
    real.build(23);
    assert.ok((counts.get('live') ?? 0) >= liveMeshes.length * 3, 'a live one is freed at once');
    assert.equal(base.atmo.root.children.length, SIZE[OTHER[name]], 'and the new one is in the group');
    clear();
  });

  ok(`${name}_a_still_never_adopts_the_prepare_made_through_the_real_record`, () => {
    clear();
    real.force(OTHER[name]);
    onWorld('grid');
    real.build(31);
    real.update(framed());
    real.force(name);
    const rec = base.atmo.prepare('data', 32, framed());
    assert.ok(rec);
    const made = [...rec.root.children];
    onWorld('data');
    real.build(32, true);
    assert.equal(base.atmo.name, name);
    assert.equal(base.atmo.root.children.length, SIZE[name]);
    assert.ok(!made.some((c) => base.atmo.root.children.includes(c)), 'not the objects made ahead');
    assert.equal(rec.root.children.length, made.length, 'the prepared objects stay where they were');
    assert.ok(rec.release().length > 0, 'and are still its own to free');
    clear();
  });
}

ok('blacklight_halo_is_shown_while_it_is_made_ahead_so_it_compiles_and_hidden_once_taken_until_placed', () => {
  clear();
  real.force('noir');
  onWorld('grid');
  real.build(41);
  real.update(framed());
  real.force('blacklight');
  const rec = base.atmo.prepare('data', 42, framed());
  const halo = rec.root.children[0];
  assert.equal(halo.visible, true, 'a build made ahead has the halo visible (a hidden object is not compiled)');
  assert.equal(halo.material.name, 'atmo:blacklight:halo');
  onWorld('data');
  base.hero = null;
  real.build(42);
  assert.equal(base.atmo.root.children[0], halo);
  assert.equal(halo.visible, false, 'the take hides it until the record places it');
  base.hero = { t: 3, at: { x: 1, y: 2, z: 3, size: 2 }, pos: [1, 2, 3] };
  real.update(framed());
  assert.equal(halo.visible, true, 'and the record shows it');
  base.hero = null;
  const roll = stage(null, { warm: true, rolled: true, wfx: false });
  const m = createBlacklight();
  m.build(roll, 3);
  assert.equal(roll.atmo.root.children[0].visible, true, 'a roll-in\'s compile sees it too');
  m.warm(roll, false);
  assert.equal(roll.atmo.root.children[0].visible, false);
  clear();
});

ok('noir_keeps_the_shading_of_what_is_bright_and_its_hard_shadows', () => {
  const num = (v) => ({ v, add: (b) => num(v + b), sub: (b) => num(v - b), mul: (b) => num(v * b) });
  const by = { min: (a, b) => num(Math.min(a.v, b.v)), clamp: (a, from, to) => num(Math.min(to, Math.max(from, a.v))) };
  const tone = (x) => noirTone(by, num(x)).v;
  assert.equal(tone(1), 1, 'white is white');
  assert.ok(tone(1) - tone(0.75) > 0.15, `a ribbon's edge under its core: ${tone(0.75).toFixed(3)} against 1`);
  assert.ok(tone(0.9) < 0.95, `nothing under white burns out (${tone(0.9).toFixed(3)})`);
  assert.equal(tone(0.14), 0, 'the shadows are crushed');
  assert.ok(tone(0.45) - tone(0.25) > 0.3, 'and hard');
  for (let x = 0.15; x < 1; x += 0.01) assert.ok(tone(x + 0.01) > tone(x), `rises all the way (${x.toFixed(2)})`);
});

ok('noir_keeps_one_colour_the_accent_and_fades_it_without_an_edge', () => {
  const vec = (v) => {
    const by = (f) => (b) => vec(v.map((x, i) => f(x, Array.isArray(b?.v) ? b.v[b.v.length > 1 ? i : 0] : b)));
    return { v, add: by((x, y) => x + y), sub: by((x, y) => x - y), mul: by((x, y) => x * y), div: by((x, y) => x / y) };
  };
  const sum = (a, b) => a.v.reduce((n, x, i) => n + x * b.v[i], 0);
  const by = {
    dot: (a, b) => vec([sum(a, b)]),
    length: (a) => vec([Math.sqrt(sum(a, a))]),
    max: (a, b) => vec(a.v.map((x) => Math.max(x, b))),
    smoothstep: (from, to, a) => vec(a.v.map((x) => { const t = Math.min(1, Math.max(0, (x - from) / (to - from))); return t * t * (3 - 2 * t); })),
  };
  const chroma = (c) => { const luma = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; return vec(c.map((x) => x - luma)); };
  const tint = (seen, accent) => noirTint(by, chroma(seen), chroma(accent)).v;
  const size = (v) => Math.hypot(...v);
  const orange = [0.78, 0.46, 0.2];
  const violet = [0.62, 0.36, 0.86];
  const own = tint(orange, orange);
  assert.ok(size(own) > size(chroma(orange).v), 'the accent itself keeps its whole colour');
  let was = own;
  let most = 0;
  for (let i = 1; i <= 100; i++) {
    const now = tint(orange.map((x, k) => x + (violet[k] - x) * (i / 100)), orange);
    most = Math.max(most, size(now.map((x, k) => x - was[k])) / size(own));
    const away = size(now.map((x, k) => x - own[k] * (size(now) / size(own))));
    assert.ok(away < 1e-6, `what is kept has the accent's own hue, at ${i} of 100 towards violet`);
    was = now;
  }
  assert.ok(most < 0.034, `from orange to violet the colour fades without an edge: ${(most * 100).toFixed(1)} % of it at most in one step of a hundred`);
  assert.ok(size(was) < 1e-6, 'violet is grey beside an orange accent');
  assert.ok(size(tint(violet, [0.5, 0.5, 0.5])) < 1e-6, 'a grey accent keeps no colour');
});

ok('the_palette_push_of_the_blacklight_ends_with_it_the_next_frame_the_rig_writes_the_palette_again', () => {
  clear();
  const frame = framed({ palette: ['#7fe0ff', '#ff7a4d'] });
  layers.update(frame);
  const before = [base.u.colA.value.r, base.u.colA.value.g, base.u.colA.value.b];
  real.force('blacklight');
  onWorld('ground');
  real.build(51);
  layers.update(frame);
  const pushed = base.u.colA.value;
  assert.ok(Math.abs(pushed.r - before[0]) > 0.05 || Math.abs(pushed.b - before[2]) > 0.05, 'blacklight moves the palette\'s first colour');
  layers.update(framed({ dt: 0.05, palette: frame.palette }));
  real.force('none');
  real.build(52);
  layers.update(frame);
  assert.deepEqual([base.u.colA.value.r, base.u.colA.value.g, base.u.colA.value.b], before, 'with it gone the palette is the palette (nothing compounds)');
  clear();
});

ok('the_atmosphere_hook_is_handed_the_picture_only_when_the_world_has_no_hook_of_its_own', () => {
  const identity = base.atmo.identity;
  const mirrorLike = (tex) => S.vec4(tex.sample(S.screenUV.oneMinus()).rgb, 1);
  for (const name of ['neonrain', 'blacklight']) {
    const ctx = stage(null, { wfx: true });
    const m = KINDS[name]();
    m.build(ctx, 4);
    const own = ctx.atmo.post;
    const reads = (world) => {
      const tex = S.texture(new T.Texture());
      let n = 0;
      const sample = tex.sample.bind(tex);
      tex.sample = (uv) => { n++; return sample(uv); };
      const out = composeHook(S, world, own, identity)(tex, S.float(0));
      assert.ok(out && out.isNode, `${name}: the composed hook is a node`);
      return n;
    };
    const plain = reads(identity);
    const moved = reads(mirrorLike);
    assert.ok(plain > 1, `${name} reads the picture about each pixel with no world hook (${plain} reads)`);
    assert.equal(moved, 1, `${name} with a world hook on reads only what the world's hook reads (${moved}): the taps never see the covered half`);
    m.dispose(ctx);
  }
});

ok('the_lamps_stand_on_the_land_the_world_shows_under_the_camera', () => {
  const ctx = stage(null, { wfx: false });
  const seen = Object.create(base);
  seen.atmo = ctx.atmo;
  seen.land = { mirror: { height: () => 7 } };
  seen.terrain = { height: () => -30 };
  const neon = createNeonRain();
  neon.build(seen, 2);
  neon.update(seen, framed(), 1);
  const lamps = ctx.atmo.root.children.find((c) => c.name === 'atmo:neonrain:lamps');
  assert.ok(lamps, 'the lamps are in the group');
  assert.equal(lamps.userData.ground.value, 7, 'the land the world shows, not the raw terrain');
  neon.dispose(seen);
});

ok('the_hook_is_made_only_with_the_effects_and_only_for_a_build_not_a_roll_in', () => {
  for (const name of ['neonrain', 'blacklight']) {
    const on = stage(null, { wfx: true, rolled: false });
    const m = KINDS[name]();
    m.build(on, 4);
    assert.notEqual(on.atmo.post, on.atmo.identity, `${name} has a post hook with the effects on`);
    assert.equal(on.atmo.hooked(name)?.hook, on.atmo.post);
    m.dispose(on);
    assert.equal(on.atmo.post, on.atmo.identity, 'the hook goes with it');
    const off = stage(null, { wfx: false, rolled: false });
    const m2 = KINDS[name]();
    m2.build(off, 4);
    assert.equal(off.atmo.post, off.atmo.identity, `${name} has the body only with the effects off`);
    assert.ok(off.atmo.root.children.length > 0, 'and its objects');
    m2.dispose(off);
    const rolled = stage(null, { wfx: true, rolled: true });
    const m3 = KINDS[name]();
    m3.build(rolled, 4);
    assert.equal(rolled.atmo.post, rolled.atmo.identity, `a rolled ${name} has the body only`);
    m3.dispose(rolled);
  }
});

ok('two_lamps_light_the_worlds_one_surface_fills_and_only_those', () => {
  const lit = [];
  for (const kind of Object.keys(FITS).filter((k) => FITS[k].includes('blacklight'))) {
    const on = stage(null, { wfx: true, rolled: false });
    on.world = { kind };
    const m = createBlacklight();
    m.build(on, 4);
    m.update(on, FRAME(), 1);
    if (on.atmo.hooked('blacklight').parts.lamps.value === 1) lit.push(kind);
    m.dispose(on);
  }
  assert.deepEqual(lit.sort(), ['space', 'tunnel', 'underwater']);
});

ok('blacklight_lets_the_songs_own_loop_show_its_colours_while_it_runs', () => {
  const on = stage(null, { wfx: true, rolled: false });
  const m = createBlacklight();
  m.build(on, 4);
  const amount = (share) => { on.patternColours = { share }; m.update(on, FRAME(), 1); return on.atmo.hooked('blacklight').parts.amount.value; };
  assert.equal(amount(0), 1);
  assert.ok(amount(1) > 0.3 && amount(1) < 0.6, `${amount(1)}: the room stays dark, the cells are seen`);
  assert.ok(amount(0.5) > amount(1) && amount(0.5) < 1, 'it goes and comes as the pattern does');
  m.dispose(on);
});

ok('blacklight_pulses_on_beat_events_only_never_in_silence_or_at_still', () => {
  // the palette's first colour after `frames` steps, `last` of them only: a pulse lifts it (the body multiplies the pair)
  const peak = (frames, o = {}) => {
    const ctx = stage(null, { wfx: false });
    ctx.hero = { t: 3, at: { x: 0, y: 0, z: 0, size: 2 }, pos: [0, 0, 0] };
    const m = createBlacklight();
    m.build(ctx, 5);
    let hi = 0;
    for (const f of frames) {
      ctx.u.colA.value.set(0.4, 0.4, 0.4);
      m.update(ctx, { ...f, ...o }, 1);
      hi = Math.max(hi, ctx.u.colA.value.r);
    }
    return hi;
  };
  const last = (frames, o = {}) => {
    const ctx = stage(null, { wfx: false });
    const m = createBlacklight();
    m.build(ctx, 5);
    let at = 0;
    for (const f of frames) {
      ctx.u.colA.value.set(0.4, 0.4, 0.4);
      m.update(ctx, { ...f, ...o }, 1);
      at = ctx.u.colA.value.r;
    }
    return at;
  };
  const silent = Array.from({ length: 12 }, () => FRAME());
  const beaten = [FRAME({ events: BEAT }), ...Array.from({ length: 11 }, () => FRAME())];
  const quiet = peak(silent);
  const beat = peak(beaten);
  const still = peak(beaten, { u: { light: 0, loud: 0.5 } });
  const calm = peak(beaten, { u: { light: 0.5, loud: 0.5 } });
  assert.ok(beat > quiet + 0.05, `a beat lifts the colour (${beat.toFixed(3)} against ${quiet.toFixed(3)})`);
  assert.ok(Math.abs(still - quiet) < 1e-9, 'Motion Still: no pulse');
  assert.ok(calm > quiet + 0.02 && calm < beat, 'Calm pulses less');
  const later = last([FRAME({ events: BEAT }), ...Array.from({ length: 60 }, () => FRAME({ dt: 0.1 }))]);
  assert.ok(Math.abs(later - quiet) < 1e-3, `with no further beat event the pulse is gone (${later} against ${quiet})`);
  const vj = peak(beaten, { vj: { level: 0 } });
  assert.ok(Math.abs(vj - quiet) < 1e-9, 'the VJ at level 0: no pulse');
});

ok('the_post_hooks_build_their_graphs_on_a_colour_node', () => {
  for (const name of ['neonrain', 'blacklight']) {
    const ctx = stage(null, { wfx: true });
    const m = KINDS[name]();
    m.build(ctx, 4);
    const hook = ctx.atmo.post;
    const out = hook(S.vec4(0.3, 0.2, 0.4, 1), S.float(0), S.texture(new T.Texture()));
    assert.ok(out && out.isNode, `${name}'s hook returns a node`);
    m.dispose(ctx);
  }
});

ok('neonrain_sheen_pulses_on_beat_events_only_never_in_silence_or_at_still', () => {
  // the sheen's beat uniform after the frames: the last frame's value
  const beatAfter = (frames, o = {}) => {
    const ctx = stage(null, { wfx: true });
    const m = createNeonRain();
    m.build(ctx, 6);
    let at = 0;
    for (const f of frames) {
      m.update(ctx, { ...f, ...o }, 1);
      at = ctx.atmo.hooked('neonrain').parts.beat.value;
    }
    m.dispose(ctx);
    return at;
  };
  const beaten = [FRAME({ events: BEAT }), FRAME({ dt: 0.02 })];
  assert.equal(beatAfter(Array.from({ length: 10 }, () => FRAME())), 0, 'silence: no pulse');
  const hit = beatAfter(beaten);
  assert.ok(hit > 0.9, `a beat event starts it (${hit})`);
  assert.equal(beatAfter(beaten, { u: { light: 0, loud: 0.5 } }), 0, 'Motion Still: no pulse');
  assert.equal(beatAfter(beaten, { vj: { level: 0 } }), 0, 'the VJ at level 0: no pulse');
  const calm = beatAfter(beaten, { u: { light: 0.5, loud: 0.5 } });
  assert.ok(calm > 0.3 && calm < hit, `Calm pulses less (${calm})`);
  assert.ok(beatAfter([FRAME({ events: BEAT }), ...Array.from({ length: 40 }, () => FRAME({ dt: 0.1 }))]) < 0.01, 'and it dies away with no further beat event');
});

ok('blacklight_glows_the_centre_piece_from_the_hero_record_whatever_kind_it_is', () => {
  const ctx = stage(null, { wfx: false });
  const m = createBlacklight();
  m.build(ctx, 5);
  const halo = ctx.atmo.root.children[0];
  m.update(ctx, FRAME(), 1);
  assert.equal(halo.visible, false, 'no record: no halo');
  ctx.hero = { t: 3, at: { x: 7, y: 8, z: 9, size: 3 }, pos: [7, 8, 9] };
  m.update(ctx, FRAME(), 1);
  assert.equal(halo.visible, true, 'the record places it');
  ctx.hero = { t: 2.9, at: { x: 7, y: 8, z: 9, size: 3 }, pos: [7, 8, 9] };
  m.update(ctx, FRAME(), 1);
  assert.equal(halo.visible, false, 'a record of another frame is not read');
  ctx.hero = { t: 3, at: { x: 7, y: 8, z: 9, size: 0 }, pos: [7, 8, 9] };
  m.update(ctx, FRAME(), 1);
  assert.equal(halo.visible, false, 'a record with no size');
  ctx.hero = { t: 3, at: { x: -2, y: 1, z: 5, size: 6 }, pos: [-2, 1, 5] };
  m.update(ctx, FRAME(), 1);
  assert.equal(halo.visible, true, 'another kind of centre piece (another place and size)');
  m.dispose(ctx);
  assert.equal(ctx.atmo.root.children.length, 0);
});

ok('the_halo_takes_a_big_pieces_size_eased_down_to_5_as_the_atmosphere_rolls_in_and_a_small_one_whole', () => {
  assert.equal(haloSizeOf(8, 0), 8, 'not yet in: the piece\'s size');
  assert.equal(haloSizeOf(8, 1), 5, 'in: capped at 5');
  assert.ok(haloSizeOf(8, 0.5) > 5 && haloSizeOf(8, 0.5) < 8, 'eased between');
  assert.equal(haloSizeOf(3, 1), 3, 'a small piece is whole');
  assert.equal(haloSizeOf(12, 0), 12, 'another reader of the size sees the old meaning at the roll-in\'s start');
});

/** Covers by their colour clusters: one colour of every hue, two and three colours, pale ones, and none. */
const cluster = (L, C, h, w = 1) => ({ L, C, h, w });
const COVERS = [
  ...Array.from({ length: 24 }, (_, i) => [cluster(0.6, 0.17, i * 15)]),
  [cluster(0.5, 0.19, 25, 0.6), cluster(0.45, 0.2, 265, 0.4)], [cluster(0.6, 0.12, 195, 0.6), cluster(0.7, 0.17, 55, 0.4)],
  [cluster(0.65, 0.27, 340, 0.5), cluster(0.85, 0.15, 195, 0.5)], [cluster(0.75, 0.14, 85, 0.7), cluster(0.4, 0.07, 60, 0.3)],
  [cluster(0.5, 0.13, 145, 0.7), cluster(0.7, 0.13, 110, 0.3)], [cluster(0.8, 0.09, 10, 0.5), cluster(0.8, 0.08, 250, 0.5)], null, null,
];

ok('a_blacklight_visit_wears_three_colours_of_the_palette_far_apart_and_never_a_hue_of_its_own', () => {
  const leads = new Array(8).fill(0);
  const orders = new Set();
  let sets = 0;
  let mixed = 0;
  COVERS.forEach((cover, i) => {
    const hexes = hexesOf(cover, `track ${i}`);
    const own = hexes.map((hex) => oklchOf(hex)[2]);
    for (let seed = 0; seed < 40; seed++) {
      const at = `cover ${i} visit ${seed}`;
      const four = inksOf(hexes, seed);
      assert.deepEqual(four, inksOf(hexes, seed), `${at}: the same again`);
      const [main, second, accent, dark] = four;
      // every hue is the palette's; on the wide areas a gold (42 to 118) leans out into the reds or the greens
      const hasGold = own.some((h) => h > 41 && h < 119);
      for (const h of [main[2], second[2]]) assert.ok(Math.min(...own.map((o) => hueGap(o, h))) < 3 || (hasGold && ((h > 28 && h < 43) || (h > 117 && h < 132))), `${at}: ${h} is not of ${own}`);
      assert.ok(Math.min(...own.map((o) => hueGap(o, accent[2]))) < 3, `${at}: the small lights' ${accent[2]} is not of ${own}`);
      // the two on the wide areas never read as one, and never as one violet between them
      assert.ok(hueGap(main[2], second[2]) >= APART - 1, `${at}: the wide colours stand ${hueGap(main[2], second[2])} degrees apart`);
      for (const [a, b] of [[main[2], second[2]], [second[2], main[2]]]) assert.ok(!(a > 266 && a < 344 && b > 216 && b < 359), `${at}: ${a} and ${b} mix into violet`);
      const mixes = [main[2], second[2]].some((h) => h > 266 && h < 344 && accent[2] > 216 && accent[2] < 359);
      mixed += mixes ? 1 : 0;
      // the room's dark is neither brown nor violet, and never the hue of a wide colour again
      assert.ok(!(dark[2] > 16 && dark[2] < 117) && !(dark[2] > 266 && dark[2] < 344) && Math.min(hueGap(dark[2], main[2]), hueGap(dark[2], second[2])) > 35, `${at}: the dark is ${dark[2]} under ${main[2]} and ${second[2]}`);
      assert.ok(Math.abs(main[0] - second[0]) > 0.02 && dark[0] <= 0.21 && Math.min(main[0], second[0], accent[0]) > 0.55, `${at}: light over dark: ${four}`);
      assert.ok(main[1] > 0.12 && second[1] > 0.12, `${at}: at full strength`);
      leads[Math.floor(main[2] / 45)]++;
      orders.add(`${i}:${Math.round(main[2] / 10)}:${Math.round(second[2] / 10)}`);
      sets++;
    }
  });
  // eighths of the wheel; the golds lean into the reds and the greens, so the first two eighths count as the reds' own two
  leads[0] = leads[1] = (leads[0] + leads[1]) / 2;
  assert.ok(Math.max(...leads) / sets < 0.2, `no hue leads over many covers: ${leads}`);
  assert.ok(mixed / sets < 0.05, `the small lights mix into violet beside a violet in ${mixed} of ${sets} visits`);
  assert.ok(orders.size / COVERS.length > 2.5, `one cover's visits differ: ${orders.size / COVERS.length} pairs of wide colours each`);
  assert.deepEqual([...ROLES], ['main', 'second', 'accent', 'dark']);
});

ok('the_blacklights_lights_take_the_palettes_colours_follow_a_new_track_and_turn_with_the_palette_cue', () => {
  const hue = (c) => oklchOf(`#${c.getHexString()}`)[2];
  const paint = () => { for (const key of Object.keys(GLOW)) base.env[key].value.setRGB(0.6, 0.55, 0.5); };
  const first = hexesOf(COVERS[2], 'one');
  const next = hexesOf(COVERS[14], 'two');
  const [ctx, other] = [stage(null, { wfx: false }), stage(null, { wfx: false })];
  const bl = createBlacklight();
  bl.build(ctx, 4);
  const lit = (hexes, colRate = 1) => { paint(); bl.update(ctx, FRAME({ palette: hexes, u: { light: 1, colRate } }), 1); return [hue(base.env.lightC.value), hue(base.env.light2C.value)]; };
  const want = (hexes) => inksOf(hexes, 4).map((t) => t[2]);
  // a light keeps a little of what it was: its hue is the ink's within a few degrees
  const near = (got, hexes, what) => got.forEach((h, i) => assert.ok(hueGap(h, want(hexes)[i]) < 14, `${what}: ${got} for ${want(hexes)}`));
  near(lit(first, 0.02), first, 'the first frame has them whole');
  assert.ok(hueGap(lit(next, 0.02)[0], want(first)[0]) < 20, 'a new track\'s colours are eased in');
  for (let i = 0; i < 400; i++) lit(next, 0.05);
  near(lit(next, 0.05), next, 'the new track');
  base.u.palShift = 0.5;
  assert.ok(hueGap(lit(next)[0], want(next)[0]) > 90, 'the palette cue turns them');
  base.u.palShift = 0;
  // with no palette in the frame, the palette the scene has now
  const alone = createBlacklight();
  alone.build(other, 4);
  layers.update(framed({ palette: first, u: { light: 1, colRate: 1 } }));
  paint();
  alone.update(other, FRAME(), 1);
  assert.ok(first.slice(0, 3).some((hex) => hueGap(oklchOf(hex)[2], hue(base.env.lightC.value)) < 14), 'the scene\'s own');
  assert.equal(HEX.lit, 0);
  bl.dispose(ctx);
  alone.dispose(other);
  clear();
});

ok('the_body_writes_a_dark_glowing_room_and_a_night_dark_with_the_effects_off', () => {
  const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  const ctx = stage(null, { wfx: false });
  const paint = () => {
    for (const key of ['sunC', 'horC', 'midC', 'zenC', 'skyB', 'ambC', 'lightC', 'light2C', 'albT', 'grassC', 'folC', 'wsC', 'wdC']) {
      base.env[key].value.setRGB(0.6, 0.5, 0.3);
    }
    base.env.exposure.value = 1;
    base.env.sunI.value = 1;
    base.env.stars.value = 0;
    base.env.fogD.value = 0.005;
    base.u.colA.value.setRGB(0.5, 0.5, 0.2);
    base.u.colB.value.setRGB(0.5, 0.2, 0.2);
  };
  paint();
  const bl = createBlacklight();
  // one big thing has a lit face, the sky or the land by visit: with the land's the sun stays
  const faces = new Set();
  for (let seed = 1; seed < 9; seed++) {
    const other = createBlacklight();
    other.build(ctx, seed);
    paint();
    other.update(ctx, FRAME(), 1);
    const sky = base.env.sunI.value < 0.5;
    faces.add(sky);
    assert.ok((sky ? lum(base.env.horC.value) : lum(base.env.ambC.value)) > 0.3, `visit ${seed}: a lit ${sky ? 'sky' : 'land'}`);
    other.dispose(ctx);
  }
  assert.equal(faces.size, 2, 'both over the visits');
  paint();
  bl.build(ctx, 1);
  bl.update(ctx, FRAME(), 1);
  assert.ok(lum(base.env.zenC.value) < 0.45, 'the far sky goes dark');
  const a = base.u.colA.value;
  const b = base.u.colB.value;
  // the pair of colours the river, the walls and the sparks read is the visit's two, far apart, at full strength
  const hueOf = (c) => oklchOf(`#${c.getHexString()}`)[2];
  const pure = (c) => Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b);
  assert.ok(pure(a) > 0.6 && pure(b) > 0.6 && hueGap(hueOf(a), hueOf(b)) > 80, `the pair glows in the visit's two colours: ${hueOf(a)} and ${hueOf(b)}`);
  assert.ok(base.env.stars.value >= 0.5 && base.env.sunI.value < 1.2);
  paint();
  bl.update(ctx, FRAME(), 0);
  assert.ok(Math.abs(base.env.zenC.value.r - 0.6) < 1e-9, 'k 0 changes nothing');
  assert.ok(Math.abs(a.r - 0.5) < 1e-9);
  bl.dispose(ctx);
  paint();
  const neon = createNeonRain();
  neon.build(ctx, 2);
  // a dark scene's light comes from the side (`rake`) and may be stronger than a moon's: it gives the land its shape
  base.env.rake.value = 1;
  neon.update(ctx, FRAME(), 1);
  const raked = base.env.sunI.value;
  assert.ok(raked > 0.7 && raked <= 1.15, `a dark scene keeps a light from the side: ${raked}`);
  paint();
  base.env.rake.value = 0;
  neon.update(ctx, FRAME(), 1);
  assert.ok(lum(base.env.zenC.value) < 0.15 && lum(base.env.horC.value) < 0.3, 'a night sky');
  assert.ok(base.env.stars.value >= 0.5 && base.env.sunI.value <= 0.6 && base.env.sunI.value >= 0.45, 'stars up, a moon\'s worth of light left to rake over the land');
  assert.ok(lum(base.env.ambC.value) > 0.03 && lum(base.env.horC.value) > 0.05, 'and the land and the horizon are never black');
  assert.ok(ctx.atmo.post === ctx.atmo.identity, 'no hook with the effects off');
  paint();
  neon.update(ctx, FRAME(), 0);
  assert.ok(Math.abs(base.env.zenC.value.r - 0.6) < 1e-9, 'k 0 changes nothing');
  neon.dispose(ctx);
  assert.equal(ctx.atmo.root.children.length, 0);
});

ok('the_rain_and_the_lamps_are_one_instanced_draw_each_and_an_update_makes_nothing_per_step', () => {
  const ctx = stage(null, { wfx: false });
  const neon = createNeonRain();
  neon.build(ctx, 2);
  const kids = ctx.atmo.root.children;
  assert.equal(kids.length, 2, 'rain and lamps');
  for (const mesh of kids) assert.ok(mesh.isInstancedMesh && mesh.count >= 36, 'one instanced draw');
  neon.dispose(ctx);
  // the source says it: an update makes no array, object, closure, template or spread
  for (const name of ['neonrain', 'blacklight']) {
    const text = readFileSync(new URL(`layers/atmo/${name}.js`, WEB), 'utf8');
    const start = text.indexOf('    update(ctx, frame, k) {');
    const body = text.slice(start, text.indexOf('    dispose(ctx) {', start));
    assert.ok(start > 0 && body.length > 200, `${name}: update found`);
    for (const [what, re] of [['new', /\bnew\b/], ['closure', /=>|\bfunction\b/], ['array literal', /[=(,:]\s*\[/], ['object literal', /[=(,:]\s*\{|return \{/], ['template', /`/], ['spread', /\.\.\./]]) {
      assert.ok(!re.test(body), `${name}.update makes a ${what} per step`);
    }
  }
});

console.log(`${n} ok`);
