/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's atmosphere seam (themes/voidgarden/layers/atmosphere-kinds.js, layers/atmosphere.js,
// layers/atmo/storm.js, noir.js, worlds/index.js's atmosphere hooks, debug.js's `atmo:` word): the table and the picks are
// pure; the seam builds a kind only when it is picked, keeps a still's pick pure and the live scene's per seed,
// builds the next visit's atmosphere beside the next world and frees it without touching the live build; storm's
// lightning obeys Motion; and the share of the time the ground and the plain ground show, over simulated hours of the
// real conductor. Run: node voidgarden-atmosphere.mjs [part of a case's name]. The share case runs `ATMO_SEEDS` (default 8)
// sessions of an hour from `ATMO_FROM` (default 0): the proof run is `ATMO_SEEDS=250 ATMO_FROM=<n>` in shards.
import assert from 'node:assert/strict';
import {
  ATMOS, CARRY, FITS, RAIN_MAX, RAIN_MIN, ROLL_CHANCE, energyBand, rainAmount, pickAtmo, rollIn, rollPick,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/atmosphere-kinds.js';
import { KINDS, atmosphereLayer } from '../../../bins/svolderd/web/themes/voidgarden/layers/atmosphere.js';
import { BOLT, SEGMENTS, boltDue, flashAt, strikeFork } from '../../../bins/svolderd/web/themes/voidgarden/layers/atmo/storm.js';
import { LIGHTS } from '../../../bins/svolderd/web/themes/voidgarden/layers/atmo/noir.js';
import { ASH, LIGHT_SHARE, gradeAsh, pickAshLook } from '../../../bins/svolderd/web/themes/voidgarden/layers/atmo/ash.js'; // 0.44.0 2.2 hook; 0.46.0 2.16 hook
import { SAND, gradeSand } from '../../../bins/svolderd/web/themes/voidgarden/layers/atmo/sandstorm.js'; // 0.44.0 2.2 hook
import { SNOW, gradeSnow } from '../../../bins/svolderd/web/themes/voidgarden/layers/atmo/snow.js'; // 0.44.0 2.2 hook
import { luma, tintTo } from '../../../bins/svolderd/web/themes/voidgarden/layers/atmo/drift.js'; // 0.44.0 2.2 hook
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import {
  IDENTITY, WORLD_KINDS, createWorldRuntime, moduleOf,
} from '../../../bins/svolderd/web/themes/voidgarden/worlds/index.js';
import { worldOf } from '../../../bins/svolderd/web/themes/voidgarden/worlds/index.js';
import { createFeed } from '../../../bins/svolderd/web/themes/voidgarden/scene-wire.js';
import { createMemory } from '../../../bins/svolderd/web/themes/voidgarden/vj/memory.js';
import { songOf } from './fixtures/vj-songs.mjs';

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

ok('the_table_names_seven_atmospheres_and_each_world_its_fits', () => {
  assert.deepEqual([...ATMOS], ['storm', 'snow', 'ash', 'neonrain', 'noir', 'blacklight', 'sandstorm']);
  assert.deepEqual([...WORLD_KINDS].sort(), Object.keys(FITS).sort(), 'a fit row for every world');
  for (const world of ['underwater', 'tunnel', 'space']) assert.deepEqual([...FITS[world]], ['noir', 'blacklight'], world);
  for (const world of WORLD_KINDS) {
    assert.ok(FITS[world].includes('noir') && FITS[world].includes('blacklight'), `${world}: noir and blacklight fit all`);
    for (const name of FITS[world]) assert.ok(ATMOS.includes(name));
  }
  const worldsOf = (name) => WORLD_KINDS.filter((w) => FITS[w].includes(name));
  assert.deepEqual(worldsOf('storm'), ['ground', 'grid', 'mirror', 'data']);
  assert.deepEqual(worldsOf('snow'), ['ground', 'sky', 'mirror']);
  assert.deepEqual(worldsOf('ash'), ['ground', 'sky', 'mirror']);
  assert.deepEqual(worldsOf('neonrain'), ['ground', 'grid', 'mirror', 'data']);
  assert.deepEqual(worldsOf('sandstorm'), ['ground', 'sky', 'grid']);
  assert.ok(Object.isFrozen(ATMOS) && Object.isFrozen(FITS) && Object.isFrozen(FITS.ground));
});

ok('pick_atmo_is_pure_fits_the_world_and_never_repeats_the_visit_before', () => {
  const seen = new Set();
  let carried = 0;
  let total = 0;
  for (let seed = 0; seed < 400; seed += 0.37) {
    for (const world of WORLD_KINDS) {
      for (let visit = 0; visit < 4; visit++) {
        for (const energy of [0.1, 0.45, 0.9]) {
          const a = pickAtmo(seed, visit, world, energy);
          assert.equal(a, pickAtmo(seed, visit, world, energy), 'pure');
          total++;
          if (a === null) continue;
          carried++;
          assert.ok(FITS[world].includes(a), `${a} fits ${world}`);
          if (world === 'ground') seen.add(a);
          const b = pickAtmo(seed, visit, world, energy, a);
          assert.notEqual(b, a, 'never the atmosphere of the visit before');
          assert.ok(b === null || FITS[world].includes(b));
        }
      }
    }
  }
  assert.deepEqual([...seen].sort(), [...ATMOS].sort(), 'every name is reachable on the ground');
  const share = carried / total;
  assert.ok(share > 0.6 && share < 0.78, `about 2 in 3 visits carry one (${share.toFixed(3)})`);
  assert.equal(pickAtmo(1, 1, 'ground', 0.5, null, ['noir']) === 'noir' || pickAtmo(1, 1, 'ground', 0.5, null, ['noir']) === null, true, 'only the names asked for');
  assert.equal(pickAtmo(1, 1, 'space', 0.5, null, ['storm']), null, 'a world that fits none of the names asked for carries none');
  assert.ok(CARRY.ground > CARRY.other);
});

ok('the_music_leans_the_pick_without_closing_any_name', () => {
  const count = (energy) => {
    const c = {};
    for (let seed = 0; seed < 3000; seed++) {
      const a = pickAtmo(seed * 0.7, 0, 'ground', energy);
      if (a) c[a] = (c[a] ?? 0) + 1;
    }
    return c;
  };
  const calm = count(0.1);
  const loud = count(0.9);
  assert.ok(calm.snow > loud.snow * 2, 'calm music snows');
  assert.ok(loud.storm > calm.storm * 2, 'loud music storms');
  for (const name of ATMOS) assert.ok(calm[name] > 0 && loud[name] > 0, `${name} reachable at both ends`);
  assert.deepEqual([0, 0.29, 0.3, 0.59, 0.6, 1].map(energyBand), [0, 0, 1, 1, 2, 2]);
});

ok('roll_in_is_pure_seeded_and_brings_a_fitting_name', () => {
  let rolled = 0;
  for (let s = 0; s < 4000; s++) {
    assert.equal(rollIn(12.5, s), rollIn(12.5, s));
    if (rollIn(s * 0.31, 3)) rolled++;
  }
  assert.ok(Math.abs(rolled / 4000 - 0.3) < 0.04 && ROLL_CHANCE === 0.3, `the roll-in rate is ${(rolled / 4000).toFixed(3)}`);
  for (const world of WORLD_KINDS) {
    for (let s = 0; s < 40; s++) assert.ok(FITS[world].includes(rollPick(s * 1.3, s, world, 0.5)), `${world}: a fit`);
  }
  assert.equal(rollPick(1, 1, 'space', 0.5, ['storm']), null);
});

/** The live scene's picking, as the layer keeps it: a visit is a change of seed or world, the pick is kept for it, and the
 * atmosphere before it is `prev`. `names` the modules there are. */
function visitor(names = ATMOS) {
  const kept = new Map();
  let key = null;
  let name = null;
  let visit = 0;
  return (seed, kind, energy) => {
    const k = `${seed}|${kind}`;
    if (k !== key) {
      visit = key === null ? 0 : visit + 1;
      if (kept.get(k) && kept.get(k) === name) kept.delete(k);
      key = k;
    }
    if (!kept.has(k)) kept.set(k, pickAtmo(seed, visit, kind, energy, name, names));
    name = kept.get(k);
    return name;
  };
}

/** One session of `seconds` through the real conductor (as voidgarden-worlds.mjs `groundShare`): the share of the time the
 * ground shows, and of it the plain ground (no atmosphere), and the visits' pairs. `songs` are looped. */
function session(seed, seconds, rate = 20) {
  const KINDS_OF_SONG = ['edm', 'flat', 'dense', 'edm', 'calm', 'flat', 'edm', 'dense'];
  const store = new Map();
  const memory = createMemory({ store: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } });
  const feed = createFeed({ memory });
  feed.director.state.seed = 12.34 + seed;
  const pick = visitor();
  let T = 0;
  let track = 0;
  const out = {
    all: 0, ground: 0, plain: 0, visits: 0, repeats: 0, carried: 0, names: {}, bad: 0,
  };
  let last = null;
  let lastKey = null;
  while (T < seconds) {
    const kind = KINDS_OF_SONG[track % KINDS_OF_SONG.length];
    const song = songOf(kind, { seed: seed + track, bars: kind === 'edm' ? null : 90 });
    if (track > 0) feed.director.track(`t${track}`, `a${seed + track}`);
    for (const step of song.steps(rate)) {
      const t = T + step.t;
      if (t > seconds) break;
      const events = feed.director.step(step.dt, {
        frame: step.frame, raw: step.raw, values: step.values, now: t * 1000, offsetMs: 0, mute: false, pause: false,
      });
      feed.vj.step(step.dt, {
        director: feed.director.state, values: step.values, events, level: 1, afford: { drift: 1, vjfx: true, wfx: true },
        wallMs: t * 1000, jump: (i, c, k) => feed.director.jump(i, c, events, k),
      });
      const d = feed.director.state;
      const key = `${d.seed}|${d.worldKind}`;
      let name = last;
      if (key !== lastKey) {
        name = pick(d.seed, d.worldKind, d.groove.energy);
        out.visits++;
        if (name !== null) out.names[name] = (out.names[name] ?? 0) + 1;
        if (name !== null && name === last) out.repeats++;
        if (name !== null && !FITS[d.worldKind].includes(name)) out.bad++;
        if (name !== null) out.carried++;
        last = name;
        lastKey = key;
      }
      out.all += step.dt;
      if (d.worldKind === 'ground') {
        out.ground += step.dt;
        if (name === null) out.plain += step.dt;
      }
    }
    T += song.seconds;
    track++;
  }
  return out;
}

ok('the_ground_shows_a_quarter_of_the_time_and_the_plain_ground_an_eighth_at_most', () => {
  const seeds = Number(process.env.ATMO_SEEDS ?? 8);
  const from = Number(process.env.ATMO_FROM ?? 0);
  const sum = {
    all: 0, ground: 0, plain: 0, visits: 0, repeats: 0, carried: 0, bad: 0, names: {},
  };
  for (let s = from; s < from + seeds; s++) {
    const r = session(s, 3600);
    for (const k of ['all', 'ground', 'plain', 'visits', 'repeats', 'carried', 'bad']) sum[k] += r[k];
    for (const [name, c] of Object.entries(r.names)) sum.names[name] = (sum.names[name] ?? 0) + c;
  }
  const ground = sum.ground / sum.all;
  const plain = sum.plain / sum.all;
  console.log(`  ${seeds} sessions x 1 h from ${from}: ground ${ground.toFixed(3)}, plain ground ${plain.toFixed(3)}, `
    + `${sum.visits} visits, ${(sum.carried / sum.visits).toFixed(3)} carry one, names ${JSON.stringify(sum.names)}`);
  assert.ok(ground >= 0.2 && ground <= 0.3, `the ground shows ${ground.toFixed(3)} of the time (0.20 to 0.30)`);
  assert.ok(plain <= 0.125, `the plain ground shows ${plain.toFixed(3)} of the time (at most 0.125)`);
  assert.equal(sum.repeats, 0, 'no two visits in a row carry the same atmosphere');
  assert.equal(sum.bad, 0, 'an atmosphere always fits its world');
  assert.deepEqual(Object.keys(sum.names).sort(), [...ATMOS].sort(), 'every atmosphere shows');
});

// ---------------------------------------------------------------- the layer, over fake kinds

/** A context for the layer with no GPU: a group that holds its children, the world's kind, the uniforms the layer resets. */
function fakeCtx(kind = 'ground') {
  class Group { constructor() { this.children = []; } add(...o) { this.children.push(...o); } remove(o) { this.children = this.children.filter((c) => c !== o); } }
  return { T: { Group }, S: {}, world: { kind }, u: { dim: { value: 0 } } };
}

/** Fake modules `storm` and `noir` that log what they are asked, one record for each instance made. */
function fakeKinds() {
  const log = [];
  const instances = [];
  const make = (name) => () => {
    const id = instances.length;
    const rec = { name, id, builds: 0, disposed: 0, updates: [] };
    instances.push(rec);
    const mesh = { name: `${name}${id}` };
    return {
      name,
      extras: true,
      build(ctx, seed) {
        rec.builds++;
        rec.warm = ctx.atmo.warm;
        rec.rolled = ctx.atmo.rolled;
        rec.ctxAtmo = ctx.atmo;
        ctx.atmo.root.add(mesh);
        if (name === 'noir') ctx.atmo.post = ctx.atmo.hook('noir', () => (c) => c);
        log.push([name, id, 'build', seed]);
      },
      update(ctx, frame, k) { rec.updates.push(k); },
      warm(ctx, on) { rec.warmed = on; },
      dispose(ctx) {
        rec.disposed++;
        ctx.atmo.root.remove(mesh);
        log.push([name, id, 'dispose']);
      },
    };
  };
  return { kinds: { storm: make('storm'), noir: make('noir') }, log, instances };
}

const FRAME = (o = {}) => ({
  dt: 0.05, u: { light: 1, loud: 0.5 }, director: { groove: { energy: 0.6 }, sections: 1, bpm: 120 }, events: [], looping: true, budget: { wfx: true },
  cam: { x: 0, y: 5, z: 0, lookX: 0, lookY: 4, lookZ: -10 }, ...o,
});

ok('the_layer_builds_a_kind_only_when_it_is_picked_and_frees_it_with_the_visit', () => {
  const ctx = fakeCtx();
  const fk = fakeKinds();
  const layer = atmosphereLayer(ctx, { kinds: fk.kinds, asked: null });
  assert.equal(fk.instances.length, 0, 'nothing is made until a visit is picked');
  const names = [];
  for (let s = 1; s <= 30; s++) {
    ctx.world.kind = s % 5 === 0 ? 'tunnel' : 'ground';
    layer.build(s * 1.7);
    names.push(ctx.atmo.name);
    layer.update(FRAME());
  }
  const made = fk.instances.length;
  assert.ok(made > 10 && made < 30, `${made} of 30 visits carried a kind`);
  assert.equal(made, names.filter(Boolean).length, 'one module build for each visit that carries one');
  for (const rec of fk.instances.slice(0, -1)) assert.equal(rec.disposed, 1, 'a module is freed by the next visit');
  layer.dispose();
  assert.ok(fk.instances.every((r) => r.disposed === 1 && r.builds === 1), 'built once, freed once');
  assert.equal(ctx.atmo.root.children.length, 0, 'nothing is left in the group');
  assert.ok(names.every((nm, i) => nm === null || nm !== names[i - 1] || i === 0), 'no two visits in a row the same');
});

ok('the_first_visit_of_a_page_builds_with_the_budgets_wfx_the_layer_was_made_with', () => {
  for (const wfx of [true, false]) {
    const ctx = fakeCtx();
    ctx.budgetWfx = wfx;
    const fk = fakeKinds();
    const layer = atmosphereLayer(ctx, { kinds: fk.kinds, asked: 'storm' });
    assert.equal(ctx.atmo.wfx, wfx, 'the record starts with it');
    layer.build(5);
    assert.equal(fk.instances.at(-1).ctxAtmo.wfx, wfx, 'the first build sees it, before any update');
  }
});

ok('a_still_builds_with_its_own_wfx_whatever_the_last_live_update_read', () => {
  for (const [live, still] of [[false, true], [true, false]]) {
    const ctx = fakeCtx();
    const fk = fakeKinds();
    const layer = atmosphereLayer(ctx, { kinds: fk.kinds, asked: 'storm' });
    layer.build(5);
    layer.update(FRAME({ budget: { wfx: live } }));
    layer.setWfx(still);
    layer.build(7, true);
    assert.equal(fk.instances.at(-1).ctxAtmo.wfx, still, 'the still\'s build sees the still\'s word, not the live update\'s');
    assert.equal(ctx.atmo.wfx, still);
  }
});

ok('a_rolled_in_atmosphere_is_the_live_one_so_the_next_visit_never_repeats_it', () => {
  let found = 0;
  for (let o = 0; o < 80; o++) {
    const ctx = fakeCtx();
    const fk = fakeKinds();
    const layer = atmosphereLayer(ctx, { kinds: fk.kinds, asked: null });
    let seed = 1 + o * 3;
    for (; seed < 200 + o * 3; seed++) {
      layer.build(seed, true);
      if (ctx.atmo.name === null) break;
    }
    layer.build(seed, false);
    if (ctx.atmo.name !== null) continue;
    layer.update(FRAME({ events: [{ type: 'section', section: 'drop' }], director: { groove: { energy: 0.6 }, sections: 4, bpm: 120 } }));
    if (ctx.atmo.name === null) continue;
    found++;
    const rolled = ctx.atmo.name;
    layer.build(300 + o * 7);
    assert.notEqual(ctx.atmo.name, rolled, 'no two visits in a row, the rolled one included');
  }
  assert.ok(found > 5, `roll-ins found (${found})`);
});

ok('a_roll_in_never_takes_the_name_made_ahead_for_the_next_visit_so_that_visits_build_adopts_it', () => {
  let tried = 0;
  let adopted = 0;
  const avail = ATMOS.filter((n) => ['storm', 'noir'].includes(n));
  for (let a = 1; a < 400 && tried < 30; a += 1.37) {
    const ctx = fakeCtx();
    const fk = fakeKinds();
    const layer = atmosphereLayer(ctx, { kinds: fk.kinds, asked: null });
    layer.build(a);
    if (ctx.atmo.name !== null) continue;
    const b = a + 50.5;
    const p = layer.prepare('ground', b, FRAME());
    if (!p) continue;
    let s = 2;
    for (; s < 60; s++) if (rollIn(a, s) && rollPick(a, s, 'ground', 0.6, avail) === p.name) break;
    if (s >= 60) { p.release(); continue; }
    tried++;
    layer.update(FRAME({ events: [{ type: 'section', section: 'drop' }], director: { groove: { energy: 0.6 }, sections: s, bpm: 120 } }));
    assert.equal(ctx.atmo.name, null, 'no roll-in of the prepared name');
    const before = fk.instances.length;
    layer.build(b);
    if (fk.instances.length === before) adopted++;
    assert.equal(ctx.atmo.name, p.name, 'the visit carries the prepared atmosphere');
    p.release();
  }
  assert.ok(tried >= 10, `cases found (${tried})`);
  assert.equal(adopted, tried, 'the build adopts the prepare: no module built on the switch frame');
});

ok('an_adopt_needs_the_same_effects_and_a_still_never_takes_the_prepare', () => {
  const make = () => {
    const ctx = fakeCtx();
    const fk = fakeKinds();
    const layer = atmosphereLayer(ctx, { kinds: fk.kinds, asked: 'storm' });
    ctx.world.kind = 'grid';
    layer.update(FRAME());
    return { ctx, fk, layer };
  };
  // the effects changed between the prepare and the build: the module made ahead is not the visit's
  let m = make();
  const rec = m.layer.prepare('grid', 5, FRAME());
  assert.ok(rec);
  const prepared = m.fk.instances.at(-1);
  m.layer.update(FRAME({ budget: { wfx: false } }));
  m.layer.build(5);
  assert.notEqual(m.fk.instances.at(-1), prepared, 'wfx differs: a module of its own is built');
  assert.equal(prepared.disposed, 0, 'the prepare is not freed by the build');
  assert.equal(rec.release().length >= 0, true);
  assert.equal(prepared.disposed, 1, 'its release frees it');
  // a still of the next visit's seed leaves the prepare in place
  m = make();
  const ahead = m.layer.prepare('grid', 5, FRAME());
  const made = m.fk.instances.at(-1);
  m.layer.build(5, true);
  assert.notEqual(m.fk.instances.at(-1), made, 'the still built its own module');
  assert.equal(made.disposed, 0, 'the prepare is left unfreed');
  const built = m.fk.instances.length;
  m.layer.build(5);
  assert.equal(m.fk.instances.length, built, 'and the live build of that visit still adopts it: nothing new is built');
  assert.equal(made.disposed, 0);
  assert.deepEqual(ahead.release(), []);
});

ok('a_revisited_seed_never_repeats_the_atmosphere_of_the_visit_just_shown', () => {
  const ctx = fakeCtx();
  const fk = fakeKinds();
  const layer = atmosphereLayer(ctx, { kinds: fk.kinds, asked: null });
  ctx.world.kind = 'ground';
  const names = [];
  // seeds come back in other orders: what was kept for a seed from before must not repeat the visit before it
  const order = [];
  for (let r = 0; r < 12; r++) for (let s = 1; s <= 7; s++) order.push(((s * (r + 3)) % 7) + 1);
  for (const s of order) {
    if (names.length && s === order[names.length - 1]) continue;
    layer.build(s * 1.3);
    names.push(ctx.atmo.name);
  }
  let repeats = 0;
  for (let i = 1; i < names.length; i++) if (names[i] !== null && names[i] === names[i - 1]) repeats++;
  assert.ok(names.filter(Boolean).length > 20, 'the visits carry kinds');
  assert.equal(repeats, 0, 'no two visits in a row the same, revisits included');
  layer.dispose();
});

ok('a_still_takes_the_pure_pick_whatever_the_live_scene_did_and_leaves_it_alone', () => {
  const ctx = fakeCtx();
  const fk = fakeKinds();
  const layer = atmosphereLayer(ctx, { kinds: fk.kinds, asked: null });
  const STILLS = Array.from({ length: 24 }, (_, i) => 3.1 + i * 1.13);
  const want = (seed) => pickAtmo(seed, 0, 'ground', 0.3, null, ['storm', 'noir']);
  const stillOf = (seed) => { layer.build(seed, true); return ctx.atmo.name; };
  const first = STILLS.map(stillOf);
  // the live scene walks through other visits (and a different energy), then the same stills again
  const live = [];
  for (let s = 0; s < 12; s++) {
    ctx.world.kind = s % 2 ? 'grid' : 'ground';
    layer.build(40 + s, false);
    live.push(ctx.atmo.name);
    layer.update(FRAME({ director: { groove: { energy: 0.95 }, sections: 1, bpm: 120 } }));
  }
  ctx.world.kind = 'ground';
  const second = STILLS.map(stillOf);
  assert.deepEqual(second, first, 'the same seed draws the same atmosphere');
  assert.deepEqual(first, STILLS.map(want), 'and it is the pure pick of the seed');
  assert.ok(first.some(Boolean) && first.some((x) => x === null), 'the stills show both atmospheres and none');
  // the live scene keeps what it picked for a seed and a world: coming back brings the same one
  ctx.world.kind = 'ground';
  layer.build(40, false);
  const again = ctx.atmo.name;
  layer.build(41, false);
  layer.build(40, false);
  assert.equal(ctx.atmo.name, again);
  const afterStill = (layer.build(9.9, true), (ctx.world.kind = 'ground', layer.build(40, false), ctx.atmo.name));
  assert.equal(afterStill, again, 'a still between does not change the visit it interrupted');
});

ok('a_forced_word_shows_that_atmosphere_for_every_seed_and_world_and_none_shows_none', () => {
  for (const [asked, want] of [['storm', 'storm'], ['noir', 'noir'], ['none', null], ['snow', null]]) {
    const ctx = fakeCtx();
    const fk = fakeKinds();
    const layer = atmosphereLayer(ctx, { kinds: fk.kinds, asked });
    for (const kind of ['ground', 'space', 'underwater', 'data']) {
      ctx.world.kind = kind;
      for (let s = 0; s < 6; s++) {
        layer.build(s * 2.9);
        assert.equal(ctx.atmo.name, want, `${asked} on ${kind}`);
        layer.build(s * 2.9, true);
        assert.equal(ctx.atmo.name, want, `${asked} in a still of ${kind}`);
      }
    }
  }
  assert.equal(debugOf('?vg-debug=atmo:storm').atmo, 'storm');
  assert.equal(debugOf('?vg-debug=atmo:noir').atmo, 'noir');
  assert.equal(debugOf('?vg-debug=atmo:none').atmo, 'none');
  assert.equal(debugOf('?vg-debug=atmo:bogus').atmo, null);
  assert.deepEqual(debugOf('?vg-debug=atmo:bogus').unknown, ['atmo:bogus']);
  assert.deepEqual(debugOf('?vg-debug=atmo:storm,world:grid').unknown, [], 'a word the page knows is not unknown');
  assert.equal(debugOf('?vg-debug=nosky').atmo, null);
});

ok('the_next_visits_atmosphere_is_built_ahead_beside_the_world_and_the_build_keeps_its_pick', () => {
  const ctx = fakeCtx();
  const fk = fakeKinds();
  const layer = atmosphereLayer(ctx, { kinds: fk.kinds, asked: null });
  ctx.world.kind = 'ground';
  // a first visit that carries none (so the next one has both kinds to choose from)
  let first = 1.5;
  while (pickAtmo(first, 0, 'ground', 0.3, null, ['storm', 'noir']) !== null) first += 0.37;
  layer.build(first);
  layer.update(FRAME());
  const onShow = ctx.atmo.name;
  assert.equal(onShow, null);
  // a next visit whose pick depends on the music: calm and loud pick different atmospheres (the music has moved by the build)
  let next = null;
  for (let s = 2; s < 400 && !next; s++) {
    const seed = s * 1.1;
    const loud = pickAtmo(seed, 1, 'grid', 0.6, onShow, ['storm', 'noir']);
    const calm = pickAtmo(seed, 1, 'grid', 0.05, onShow, ['storm', 'noir']);
    if (loud && calm && loud !== calm) next = { seed, name: loud };
  }
  assert.ok(next, 'some next visit leans with the music');
  const before = fk.instances.length;
  assert.equal(typeof ctx.atmo.prepare, 'function', 'the record the world runtime reads has `prepare`');
  const rec = ctx.atmo.prepare('grid', next.seed, FRAME());
  assert.equal(rec.name, next.name);
    assert.equal(fk.instances.length, before + 1, 'one more module built, beside the one on show');
  const prepared = fk.instances.at(-1);
  assert.equal(prepared.warm, true, 'built to be compiled: its rare draws are shown');
  assert.notEqual(prepared.ctxAtmo, ctx.atmo, 'on a scratch record of its own');
  assert.equal(ctx.atmo.root.children.length, 0, 'nothing of it in the scene on show');
  assert.equal(rec.root.children.length, 1, 'its objects are in its own group, for the stage');
  // the real build of that world finds the same atmosphere, though the music has gone calm since
  layer.update(FRAME({ director: { groove: { energy: 0.05 }, sections: 1, bpm: 120 } }));
  ctx.world.kind = 'grid';
  layer.build(next.seed);
  assert.equal(ctx.atmo.name, next.name, 'the build keeps the pick the prepare made');
  const live = fk.instances.at(-1);
  assert.equal(live, prepared, 'the build adopts the module made ahead: nothing is built again');
  assert.equal(fk.instances.length, before + 1, 'no module built at the take');
  assert.equal(ctx.atmo.root.children.length, 1, 'its objects are in the live group');
  assert.equal(prepared.warm, true, 'built warm, as made ahead');
  assert.equal(prepared.warmed, false, 'the adopt ends the warm state (the storm\'s deck goes back to its backdrop layer)');
  // the world runtime then lets the prepared record go: it frees nothing of the live module
  assert.deepEqual(rec.release(), []);
  assert.equal(prepared.disposed, 0, 'the live module is not freed by the prepared one\'s release');
  assert.equal(ctx.atmo.root.children.length, 1);
  // the one on show is not made again for its own seed
  assert.equal(layer.prepare('grid', next.seed, FRAME()), null);
  // a prepare that is not taken (another seed) is freed by its release
  const other = layer.prepare('tunnel', next.seed + 5, FRAME());
  if (other) {
    const made = fk.instances.at(-1);
    layer.build(next.seed + 9);
    other.release();
    assert.equal(made.disposed, 1, 'a mismatched prepare is disposed by its release');
  }
});

ok('a_prepared_post_hook_is_the_one_the_build_uses_and_the_pair_is_composed_once', () => {
  const fk = fakeKinds();
  const only = { noir: fk.kinds.noir };
  const ctx = fakeCtx('mirror');
  const layer = atmosphereLayer(ctx, { kinds: only, asked: null });
  const worldHook = (t) => t;
  // a visit with none on show, and a next visit that carries noir
  let show = null;
  let next = null;
  for (let s = 1; s < 300 && !(show !== null && next !== null); s++) {
    const there = fakeCtx('mirror');
    const l2 = atmosphereLayer(there, { kinds: only, asked: null });
    l2.build(s * 1.3, false);
    if (there.atmo.name === null && show === null) show = s * 1.3;
    else if (there.atmo.name === 'noir' && next === null) next = s * 1.7;
  }
  assert.ok(show !== null && next !== null);
  layer.build(show, false);
  assert.equal(ctx.atmo.name, null);
  const rec = layer.prepare('mirror', 5.5, FRAME());
  const ahead = layer.prepare('mirror', next, FRAME());
  const rolled = [rec, ahead].find((r) => r && r.name === 'noir');
  assert.ok(rolled, 'a prepared noir');
  const hook = ctx.atmo.compose(worldHook, rolled.post);
  assert.notEqual(hook, worldHook);
  ctx.world.kind = 'mirror';
  layer.build(next, false);
  if (ctx.atmo.name === 'noir') {
    assert.equal(ctx.atmo.post, rolled.post, 'the build sets the hook the prepared module set');
    assert.equal(ctx.atmo.compose(worldHook), hook, 'the same composed hook for the same pair: a warmed pipeline is taken');
  }
  layer.build(next + 100, true);
  const again = ctx.atmo.compose(worldHook, rolled.post);
  assert.equal(again, hook, 'composed once for the pair, whatever the visits between');
  assert.equal(ctx.atmo.compose(IDENTITY, IDENTITY), IDENTITY);
  assert.equal(ctx.atmo.compose(worldHook, IDENTITY), worldHook, 'no atmosphere hook: the world\'s own');
  const forced = fakeCtx('mirror');
  const same = atmosphereLayer(forced, { kinds: fk.kinds, asked: 'noir' });
  same.build(2.2);
  assert.equal(same.prepare('mirror', 5.5, FRAME()), null, 'the atmosphere on show is not made again');
});

ok('a_section_change_may_roll_an_atmosphere_into_a_visit_with_none_over_a_bar_and_never_in_a_still', () => {
  const sections = (offset) => {
    const ctx = fakeCtx();
    const fk = fakeKinds();
    const layer = atmosphereLayer(ctx, { kinds: fk.kinds, asked: null });
    // a seed whose visit carries none
    let seed = 1 + offset;
    for (; seed < 200 + offset; seed++) {
      layer.build(seed, true);
      if (ctx.atmo.name === null) break;
    }
    layer.build(seed, false);
    return { ctx, fk, layer, seed };
  };
  let rolled = 0;
  let tried = 0;
  for (let o = 0; o < 80; o++) {
    const { ctx, fk, layer, seed } = sections(o * 3);
    if (ctx.atmo.name !== null) continue;
    tried++;
    const section = 4;
    const wants = rollIn(seed, section);
    layer.update(FRAME({ events: [{ type: 'section', section: 'drop' }], director: { groove: { energy: 0.6 }, sections: section, bpm: 120 } }));
    assert.equal(ctx.atmo.name !== null, wants, 'a section change rolls one in exactly when the seed says');
    if (wants) {
      rolled++;
      const rec = fk.instances.at(-1);
      assert.equal(rec.rolled, true, 'it is told it rolled in');
      assert.ok(rec.updates[0] < 0.05, 'it starts at 0');
      for (let i = 0; i < 100; i++) layer.update(FRAME({ dt: 0.1 }));
      assert.equal(rec.updates.at(-1), 1, 'and reaches 1 over a bar');
      const at = rec.updates.findIndex((k) => k >= 1);
      assert.ok(at >= 18 && at <= 24, `a bar of 2 s at 120 bpm: reached after ${at} steps of 0.1 s`);
    }
  }
  assert.ok(tried > 20 && rolled > 2, `${rolled} of ${tried} rolled`);
  // a still, a frame that is not live, Motion Still: none
  const { ctx, layer, seed } = sections(0);
  for (const frame of [FRAME({ looping: false }), FRAME({ u: { light: 0, loud: 0.5 } })]) {
    for (let s = 0; s < 40; s++) {
      layer.update({ ...frame, events: [{ type: 'section', section: 'drop' }], director: { groove: { energy: 0.6 }, sections: s, bpm: 120 } });
    }
    assert.equal(ctx.atmo.name, null, 'no roll-in');
  }
  assert.ok(seed > 0);
});

ok('storm_lightning_needs_a_loud_hit_motion_above_still_and_a_second_between_bolts', () => {
  const peak = [{ type: 'peak', flash: true }];
  assert.equal(boltDue(peak, 1, 0.6, 5, 1), true, 'a flash peak on loud music');
  assert.equal(boltDue([{ type: 'kick', amp: 0.9 }], 1, 0.6, 5, 1), true, 'a hard kick');
  assert.equal(boltDue([{ type: 'kick', amp: 0.4 }], 1, 0.6, 5, 1), false, 'a soft kick is no bolt');
  assert.equal(boltDue([{ type: 'peak', flash: false }], 1, 0.6, 5, 1), false, 'a peak the director marked as no flash');
  assert.equal(boltDue(peak, 0, 0.6, 5, 1), false, 'Motion Still and reduced motion (level 0): no lightning');
  assert.equal(boltDue(peak, 0.5, 0.6, 5, 1), true, 'Calm still has it (half as bright)');
  assert.equal(boltDue(peak, 1, 0.1, 5, 1), false, 'quiet music');
  assert.equal(boltDue(peak, 1, 0.6, BOLT.gapS - 0.1, 1), false, 'a second between bolts');
  assert.equal(boltDue(peak, 1, 0.6, 5, 0.4), false, 'not while it has barely rolled in');
  assert.equal(boltDue([], 1, 0.6, 5, 1), false, 'a still carries no events: no bolt');
  assert.equal(boltDue(undefined, 1, 0.6, 5, 1), false);
  assert.equal(flashAt(-0.1), 0);
  assert.ok(flashAt(0) > 0.99 && flashAt(0.05) < flashAt(0), 'a bright start that falls');
  assert.ok(flashAt(0.1) < flashAt(0.12) + 0.5 && flashAt(0.13) > 0.4 * flashAt(0.11), 'a second glow after a gap');
  assert.equal(flashAt(BOLT.lengthS + 0.01), 0, 'over');
  let last = 0;
  for (let a = 0; a <= BOLT.lengthS; a += 0.01) last = Math.max(last, flashAt(a));
  assert.ok(last <= 1);
});

await okLater('storm_made_ahead_hands_every_free_back_a_live_storm_frees_at_once_and_a_held_time_shows_no_bolt', async () => {
  const WEBDIR = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
  const T = await import(new URL('../../../bins/svolderd/web/themes/voidgarden/vendor/three.webgpu.js', import.meta.url).href);
  const S = await import(new URL('../../../bins/svolderd/web/themes/voidgarden/vendor/three.tsl.js', import.meta.url).href);
  const { createLayers } = await import(`${WEBDIR}layers.js`);
  const { createStorm } = await import(`${WEBDIR}layers/atmo/storm.js`);
  const caps = { tier: 'webgl2', compute: true, neighbours: false, timestamps: false, maxParticles: 40000 };
  const gpu = { T, S, tier: 'webgl2', caps, renderer: { compute() {}, getDrawingBufferSize: (v) => v.set(1280, 800) }, render() {} };
  const layers = createLayers(gpu, { seed: 1 });
  const base = layers.ctx;
  const count = { n: 0 };
  const spy = (o) => {
    for (const r of [o.geometry, o.material, o]) { const was = r.dispose?.bind(r); r.dispose = () => { count.n++; was?.(); }; }
  };
  const run = (held) => {
    const stage = Object.create(base);
    const scratch = base.atmo.scratch();
    scratch.held = held;
    stage.atmo = scratch;
    const storm = createStorm();
    storm.build(stage, 3.3);
    const meshes = [...scratch.root.children];
    meshes.forEach(spy);
    count.n = 0;
    storm.dispose(stage);
    return { meshes, count: count.n, scratch };
  };
  const held = [];
  const ahead = run(held);
  assert.equal(ahead.count, 0, 'a storm made ahead frees nothing itself');
  assert.equal(held.length, ahead.meshes.length * 3 + 1, 'it hands back each geometry, material and render object, and the fork table');
  assert.equal(typeof held.at(-1).dispose, 'function', 'the table among them');
  assert.equal(ahead.scratch.root.children.length, 0, 'its objects are out of the group');
  const live = run(null);
  assert.ok(live.count >= live.meshes.length * 3, 'a live storm frees geometry, material and render object at once');

  // a bolt while time is held (a stutter's dt 0) is not on the screen, and falls away once time runs
  const stage = Object.create(base);
  stage.atmo = base.atmo.scratch();
  const storm = createStorm();
  storm.build(stage, 3.3);
  const shown = () => stage.atmo.root.children.filter((o) => o.visible).length;
  const step = (dt, events = []) => storm.update(stage, {
    dt, events, vj: { level: 1 }, u: { light: 1, loud: 0.8 }, cam: {
      x: 0, y: 15, z: 0, lookX: 0, lookY: 9, lookZ: -34,
    },
  }, 1);
  step(1 / 30);
  const dark = shown();
  step(1 / 30, [{ type: 'kick', amp: 1 }]);
  assert.ok(shown() > dark, 'a loud kick brings a bolt');
  for (let i = 0; i < 60; i++) {
    step(0);
    assert.equal(shown(), dark, 'a held time shows no bolt');
  }
  step(1 / 30);
  assert.ok(shown() > dark, 'the rest of the bolt follows');
  for (let i = 0; i < 30; i++) step(1 / 30);
  assert.equal(shown(), dark, 'and it ends');
  storm.dispose(stage);
});

ok('a_fork_is_seeded_reaches_the_ground_and_fits_its_table', () => {
  const at = { x: 30, z: -60, groundY: 2, topY: 80 };
  const a = new Float32Array(SEGMENTS * 8);
  const b = new Float32Array(SEGMENTS * 8);
  const na = strikeFork(a, 3.3, 0, at);
  const nb = strikeFork(b, 3.3, 0, at);
  assert.deepEqual(a, b, 'the same seed and strike, the same fork');
  assert.equal(na, nb);
  assert.ok(na >= 16 && na <= SEGMENTS, `${na} segments`);
  const c = new Float32Array(SEGMENTS * 8);
  strikeFork(c, 3.3, 1, at);
  assert.notDeepEqual(a, c, 'the next strike is another fork');
  assert.equal(a[1], at.topY, 'the trunk starts at the cloud');
  assert.ok(Math.abs(a[15 * 8 + 5] - at.groundY) < 1e-3, 'and reaches the ground');
  for (let i = 0; i < na; i++) assert.ok(a[i * 8 + 3] > 0 && a[i * 8 + 7] >= 0, 'every segment has a width');
  for (let i = na * 8; i < a.length; i++) assert.equal(a[i], 0, 'the rest of the table draws nothing');
});

ok('noir_writes_the_sky_grey_and_the_modules_are_the_table_the_lanes_extend', () => {
  for (const name of ['storm', 'noir']) assert.ok(KINDS[name], `${name} has a module`);
  assert.ok(Object.keys(KINDS).every((name) => ATMOS.includes(name)), 'every module is a name of the table');
  assert.ok(Object.isFrozen(KINDS));
  for (const f of Object.values(KINDS)) {
    const m = f();
    for (const key of ['build', 'update', 'dispose']) assert.equal(typeof m[key], 'function');
    assert.equal(typeof m.extras, 'boolean');
  }
  const colour = (r, g, b) => ({ r, g, b, multiplyScalar(k) { this.r *= k; this.g *= k; this.b *= k; return this; } });
  const env = Object.fromEntries(LIGHTS.map((name) => [name, { value: colour(0.8, 0.3, 0.2) }]));
  env.exposure = { value: 1 };
  const u = { colB: { value: colour(0.2, 0.7, 0.9) }, colA: { value: colour(0.9, 0.1, 0.1) } };
  const noir = KINDS.noir();
  const atmo = { wfx: false, rolled: false, hooked: () => null, hook() { throw new Error('no hook without wfx'); }, post: IDENTITY, identity: IDENTITY };
  noir.build({ atmo });
  noir.update({ env, u, atmo }, {}, 1);
  for (const name of LIGHTS) {
    const c = env[name].value;
    assert.ok(Math.abs(c.r - c.g) < 1e-9 && Math.abs(c.g - c.b) < 1e-9, `${name} is grey`);
  }
  assert.ok(Math.abs(u.colB.value.r - u.colB.value.g) < 1e-9, 'the second colour is grey');
  assert.deepEqual([u.colA.value.r, u.colA.value.g, u.colA.value.b], [0.9, 0.1, 0.1], 'the accent is kept');
  assert.equal(atmo.post, IDENTITY, 'with the effects off noir is the body only');
  // half rolled in: halfway to grey
  const env2 = { ...env, sunC: { value: colour(0.8, 0.3, 0.2) } };
  noir.update({ env: env2, u, atmo }, {}, 0.5);
  const c = env2.sunC.value;
  assert.ok(c.r > c.g + 0.05, 'a roll-in is halfway: some colour still');
});

// ---------------------------------------------------------------- the world runtime builds the atmosphere beside the world

/** A runtime over a fake `a` world and a fake atmosphere (`ctx.atmo`) that logs what it is asked. */
function runtimeWith() {
  const log = [];
  const T = { Scene: class { constructor() { this.children = []; } add(o) { this.children.push(o); } remove(o) { this.children = this.children.filter((c) => c !== o); } traverse(f) { f(this); this.children.forEach(f); } } };
  const land = {
    applyWorld() {}, warmWorld(h) { log.push(['warm', h.post === IDENTITY ? 'plain' : 'atmosphere-post']); return []; }, releaseWorld() {},
  };
  const chain = { applyWorld() { log.push(['chain', ctx.world.post === IDENTITY ? 'plain' : 'composed']); }, warmWorld() { return Promise.resolve(); }, releaseWorld() {} };
  const scene = new T.Scene();
  const gate = {};
  const pending = new Promise((resolve) => { gate.open = resolve; });
  const gpu = { compile: (sc) => { log.push(['compile', sc.children.map((c) => c.tag ?? 'obj')]); return pending; } };
  const post = (c) => c;
  const parts = { geometry: 0, material: 0, object: 0, table: 0 };
  const atmo = {
    prepare(kind, seed) {
      log.push(['atmo-prepare', kind, seed]);
      const mesh = { tag: 'atmo-root', geometry: { dispose() { parts.geometry++; } }, material: { dispose() { parts.material++; } } };
      // a render object (the fake's `mesh.dispose`) and a table, handed back for the runtime to free late
      const object = { dispose() { parts.object++; } };
      const table = { dispose() { parts.table++; } };
      return { name: 'noir', root: mesh, post, release() { log.push(['atmo-release']); return [mesh.geometry, mesh.material, object, table]; } };
    },
    compose: (world, own = post) => (own === IDENTITY ? world : Object.assign((t) => own(world(t)), { composed: true })),
    post,
  };
  const ctx = { T, terrain: { riverX: (z) => z, height: () => 0 }, land, chain, scene, gpu, camera: {}, atmo };
  const mod = {
    name: 'a', off: [], flight: () => null,
    build(c) { c.world.vertex = (x) => x; }, update() {}, dispose() {},
  };
  const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), a: mod });
  rt.select('ground');
  rt.build(1);
  log.length = 0;
  return {
    rt, ctx, log, scene, gate, parts,
  };
}
const WFRAME = { budget: { wfx: true }, cam: {} };

ok('prepare_builds_the_next_atmosphere_in_the_scratch_scene_and_composes_its_hook_for_the_warm', () => {
  const { rt, log, scene } = runtimeWith();
  rt.prepare('a', 7, WFRAME);
  assert.deepEqual(log, [['atmo-prepare', 'a', 7], ['warm', 'atmosphere-post'], ['compile', ['atmo-root']]]);
  assert.equal(scene.children.length, 0, 'nothing in the real scene');
  // the ground is prepared too: it has a scratch scene for the atmosphere
  const g = runtimeWith();
  g.rt.select('a');
  g.rt.build(2);
  g.log.length = 0;
  g.rt.prepare('ground', 9, WFRAME);
  assert.deepEqual(g.log, [['atmo-prepare', 'ground', 9], ['warm', 'atmosphere-post'], ['compile', ['atmo-root']]]);
});

await okLater('a_dropped_prepare_frees_its_atmosphere_at_once_and_defers_the_gpu_frees_with_the_world_s', async () => {
  const { rt, log, parts, gate } = runtimeWith();
  rt.prepare('a', 7, WFRAME);
  log.length = 0;
  rt.prepare(null);
  assert.deepEqual(log.filter((e) => e[0] === 'atmo-release'), [['atmo-release']], 'its module is let go at once');
  assert.deepEqual([parts.geometry, parts.material, parts.object, parts.table], [0, 0, 0, 0], 'the geometry, material, render object and table wait for the compile that reads them');
  gate.open();
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.deepEqual([parts.geometry, parts.material, parts.object, parts.table], [1, 1, 1, 1], 'then they are freed, each once');
});

await okLater('a_taken_prepare_keeps_the_atmosphere_s_render_objects_until_the_live_build_has_drawn', async () => {
  const { rt, parts, gate } = runtimeWith();
  rt.prepare('a', 7, WFRAME);
  gate.open();
  await new Promise((resolve) => { setImmediate(resolve); });
  rt.select('a');
  rt.build(7);
  assert.deepEqual([parts.object, parts.table], [0, 0], 'a take frees no render object of the prepared twin at once');
  for (let i = 0; i < 3; i++) rt.update(WFRAME);
  assert.deepEqual([parts.object, parts.table], [0, 0], 'nor within the lingering updates');
  for (let i = 0; i < 2; i++) rt.update(WFRAME);
  assert.deepEqual([parts.object, parts.table], [1, 1], 'then each is freed once');
});

ok('building_the_world_puts_the_atmosphere_hook_after_the_world_s_before_the_chain_takes_it', () => {
  const { rt, log } = runtimeWith();
  rt.select('a');
  rt.build(3);
  assert.deepEqual(log.filter((e) => e[0] === 'chain'), [['chain', 'composed']]);
  rt.select('ground');
  rt.build(4);
  assert.ok(log.some((e) => e[0] === 'chain' && e[1] === 'composed'), 'an atmosphere on the ground too');
});

// ---------------------------------------------------------------- snow, ash and sandstorm

/** A colour with the fields the grading reads and writes. */
const rgb = (r, g, b) => ({ r, g, b, setRGB(a, c, d) { this.r = a; this.g = c; this.b = d; return this; }, multiplyScalar(k) { this.r *= k; this.g *= k; this.b *= k; return this; } });
const sat = (c) => Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b);

/** The sky's uniforms as the sky layer leaves them (a green day), by name. */
function dayEnv() {
  const env = {};
  for (const [name, c] of Object.entries({
    sunC: [1, 0.9, 0.7], horC: [0.5, 0.62, 0.45], midC: [0.3, 0.5, 0.6], zenC: [0.12, 0.25, 0.5], skyB: [0.4, 0.5, 0.55], ambC: [0.2, 0.3, 0.25],
    lightC: [0.8, 0.75, 0.6], light2C: [0.3, 0.4, 0.6], albT: [1, 1.05, 0.95], grassC: [0.12, 0.3, 0.1], folC: [0.15, 0.3, 0.12], wsC: [0.2, 0.4, 0.5], wdC: [0.1, 0.2, 0.3],
  })) env[name] = { value: rgb(...c) };
  Object.assign(env, {
    sunI: { value: 1 }, glowI: { value: 1 }, fogD: { value: 0.005 }, mist: { value: 0.3 }, cloud: { value: 0.1 }, stars: { value: 0.4 }, exposure: { value: 1 },
    fogT: { value: rgb(1, 1, 1) }, fogK: { value: 0 },
  });
  return env;
}
const value = (env) => Object.fromEntries(Object.entries(env).map(([name, o]) => [name, typeof o.value === 'number' ? o.value : { r: o.value.r, g: o.value.g, b: o.value.b }]));

/** The same sky at night: every colour a tenth as bright (the horizon's luma about 0.05). */
function nightEnv() {
  const env = dayEnv();
  for (const name of Object.keys(env)) {
    const c = env[name].value;
    if (typeof c === 'object' && name !== 'fogT') c.multiplyScalar(0.1);
  }
  return env;
}

ok('the_grading_lifts_a_night_to_the_looks_floors_and_the_fog_has_unit_brightness', () => {
  const night = nightEnv();
  assert.ok(luma(night.horC.value) < 0.07, 'the test sky is a night');
  const snow = nightEnv();
  gradeSnow(snow, 1);
  assert.ok(luma(snow.horC.value) >= 0.12 && luma(snow.midC.value) >= 0.1 && luma(snow.zenC.value) >= 0.08, 'snow: a dim pale haze at night');
  assert.ok(luma(snow.ambC.value) >= 0.09 && luma(snow.grassC.value) >= 0.065, 'snow: the land is lit and pale');
  for (const name of ['albT', 'grassC', 'ambC']) {
    const c = snow[name].value;
    assert.ok(c.b / c.r < 1.12, `snow: ${name} is near neutral (blue over red ${(c.b / c.r).toFixed(2)}): the land reads white, not blue`);
  }
  const ash = nightEnv();
  gradeAsh(ash, 1);
  assert.ok(luma(ash.horC.value) >= 0.095 && luma(ash.horC.value) < luma(snow.horC.value) * 0.85, 'ash: a mid grey, a real step darker than snow');
  assert.ok(luma(ash.grassC.value) >= 0.05 && sat(ash.grassC.value) < 0.06, 'ash: the land grey');
  assert.equal(ash.exposure.value, 1, 'ash: the light is not cut');
  const light = nightEnv();
  gradeAsh(light, 1, 'light');
  assert.ok(luma(light.horC.value) >= 0.25 && luma(light.horC.value) > luma(ash.horC.value) * 2, 'ash light: the milky grey, well over the dim look');
  assert.ok(luma(light.grassC.value) >= 0.12 && sat(light.grassC.value) < 0.08, 'ash light: the land pale and grey');
  const sand = nightEnv();
  gradeSand(sand, 1);
  const h = sand.horC.value;
  assert.ok(luma(h) >= 0.13 && h.r > h.g * 1.5 && h.g > h.b * 1.8, `sandstorm: a warm orange horizon at night (${h.r.toFixed(2)}, ${h.g.toFixed(2)}, ${h.b.toFixed(2)})`);
  assert.ok(sand.grassC.value.r > sand.grassC.value.b * 1.8 && luma(sand.ambC.value) >= 0.07, 'sandstorm: the land is lit and sand');
  for (const [name, env] of [['snow', snow], ['ash', ash], ['sandstorm', sand]]) {
    assert.ok(Math.abs(luma(env.fogT.value) - 1) < 0.02, `${name}: the fog's tint has unit brightness (${luma(env.fogT.value).toFixed(3)})`);
  }
  // the fog tint follows the roll-in: none at k 0
  const none = nightEnv();
  gradeSand(none, 0);
  assert.deepEqual([none.fogT.value.r, none.fogT.value.g, none.fogT.value.b], [1, 1, 1], 'k 0 leaves the fog tint');
  assert.ok(sand.fogD.value > night.fogD.value * 8, 'a short sight');
});

ok('tint_to_keeps_the_brightness_and_moves_the_hue_by_the_amount', () => {
  const c = rgb(0.4, 0.2, 0.1);
  const l = luma(c);
  tintTo(c, [0.5, 0.5, 0.5], 1);
  assert.ok(Math.abs(luma(c) - l) < 1e-9 && sat(c) < 1e-9, 'a full tint to grey: the same brightness, no colour');
  const d = rgb(0.4, 0.2, 0.1);
  tintTo(d, [0.5, 0.5, 0.5], 0.5);
  assert.ok(sat(d) > 0.05 && sat(d) < sat(rgb(0.4, 0.2, 0.1)), 'half way');
  const e = rgb(0.4, 0.2, 0.1);
  tintTo(e, [1, 1, 1], 0, 2);
  assert.deepEqual([e.r, e.g, e.b], [0.4, 0.2, 0.1], 'no amount, no change');
  tintTo(e, [1, 1, 1], 1, 2);
  assert.ok(Math.abs(luma(e) - 2 * l) < 1e-9, 'the boost scales the brightness');
  const dark = rgb(0.02, 0.02, 0.02);
  tintTo(dark, [1, 1, 1], 1, 1, 0.5);
  assert.ok(Math.abs(luma(dark) - 0.5) < 1e-9, 'a floor lifts a dark colour to it');
  const dim = rgb(0.02, 0.02, 0.02);
  tintTo(dim, [1, 1, 1], 0.5, 1, 0.5);
  assert.ok(luma(dim) > 0.1 && luma(dim) < 0.2, 'the floor is scaled by the amount, and so is the step toward it');
});

ok('snow_whitens_the_land_into_a_pale_haze_and_thickens_the_fog_by_the_roll_in', () => {
  const env = dayEnv();
  const base = value(env);
  gradeSnow(env, 0);
  assert.deepEqual(value(env), { ...base, cloud: 0.1, stars: 0.4 }, 'k 0: nothing changes');
  gradeSnow(env, 1);
  assert.ok(env.albT.value.r > base.albT.r * 1.5, `the albedo is scaled up (${env.albT.value.r.toFixed(2)})`);
  assert.ok(sat(env.grassC.value) < sat(base.grassC) * 0.3 && luma(env.grassC.value) > luma(base.grassC), 'the grass is pale and cold');
  assert.ok(sat(env.horC.value) < sat(base.horC), 'a pale, near-neutral haze at the horizon');
  assert.ok(env.fogD.value > base.fogD * 3, 'thick fog');
  assert.ok(env.stars.value < 0.01 && env.cloud.value >= 0.3 && env.sunI.value > 0.7, 'no stars, a thin overcast, the sun kept as a pale disc');
  assert.ok(env.glowI.value > 1.4, 'with a wide glow');
  const half = dayEnv();
  gradeSnow(half, 0.5);
  assert.ok(half.albT.value.r > base.albT.r * 1.2 && half.albT.value.r < env.albT.value.r, 'a roll-in is halfway');
  assert.ok(SNOW.albedo > 0.5 && SNOW.rows.every((row) => dayEnv()[row[0]]), 'the rows name the sky\'s colours');
});

ok('ash_greys_the_land_warm_and_dims_the_sun', () => {
  const env = dayEnv();
  const base = value(env);
  gradeAsh(env, 0);
  assert.deepEqual(value(env), { ...base, cloud: 0.1, stars: 0.4 }, 'k 0: nothing changes');
  gradeAsh(env, 1);
  assert.ok(sat(env.grassC.value) < sat(base.grassC) * 0.2, 'the grass is grey');
  assert.ok(sat(env.horC.value) < sat(base.horC) * 0.6 && env.horC.value.r > env.horC.value.b, 'a grey with a brown warmth');
  assert.ok(env.sunI.value < 0.6 && env.exposure.value >= 1, 'a dull sun, the light not cut');
  assert.ok(env.fogD.value > base.fogD * 2 && env.cloud.value >= 0.5, 'a fog and an overcast');
  assert.ok(sat(env.wsC.value) < sat(base.wsC), 'the water greyed too');
  assert.ok(ASH.looks.dim.rows.every((row) => dayEnv()[row[0]]));
});

ok('ash_picks_its_look_from_the_seed_half_and_half', () => {
  assert.equal(LIGHT_SHARE, 0.5);
  assert.deepEqual(Object.keys(ASH.looks).sort(), ['dim', 'light']);
  assert.equal(ASH.looks.light.albedo, 3);
  assert.equal(ASH.looks.dim.albedo, 0.8);
  let light = 0;
  for (let seed = 0; seed < 200; seed++) {
    const look = pickAshLook(seed);
    assert.ok(look === 'light' || look === 'dim');
    assert.equal(pickAshLook(seed), look, `seed ${seed} always gets the same look`);
    if (look === 'light') light++;
  }
  console.log(`  ash light share over 200 seeds: ${light / 200}`);
  assert.ok(light >= 80 && light <= 120, `the share of light is near half (${light} of 200)`);
  assert.equal(debugOf('?vg-debug=ash:light').ash, 'light');
  assert.equal(debugOf('?vg-debug=ash:dim').ash, 'dim');
  assert.equal(debugOf('?vg-debug=ash:dim').unknown.length, 0);
  assert.deepEqual(debugOf('?vg-debug=ash:grey').unknown, ['ash:grey']);
});

ok('sandstorm_turns_the_light_orange_and_cuts_the_sight', () => {
  const env = dayEnv();
  const base = value(env);
  gradeSand(env, 0);
  assert.deepEqual(value(env), { ...base, cloud: 0.1, stars: 0.4 }, 'k 0: nothing changes');
  gradeSand(env, 1);
  const h = env.horC.value;
  assert.ok(h.r > h.g * 1.3 && h.g > h.b * 1.5, `an orange horizon (${h.r.toFixed(2)}, ${h.g.toFixed(2)}, ${h.b.toFixed(2)})`);
  assert.ok(env.fogD.value > base.fogD * 4, 'a short sight');
  assert.ok(env.fogT.value.r > env.fogT.value.g && env.fogK.value >= 0.8, 'the fog is orange');
  assert.ok(env.cloud.value < 0.01 && env.stars.value < 0.01, 'no cloud, no stars');
  assert.ok(env.grassC.value.r >= env.grassC.value.g * 0.95 && env.grassC.value.r > env.grassC.value.b * 1.6, 'the land is dry sand: the green gone yellow');
  assert.ok(SAND.rows.every((row) => dayEnv()[row[0]]));
});

/** A real context (the layers' own, no GPU) and the vendored namespaces. */
async function realContext(tier = 'webgl2') {
  const WEB = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url);
  const T = await import(new URL('vendor/three.webgpu.js', WEB).href);
  const S = await import(new URL('vendor/three.tsl.js', WEB).href);
  const { createLayers } = await import(new URL('layers.js', WEB).href);
  const caps = { tier, compute: true, neighbours: false, timestamps: false, maxParticles: 40000 };
  const gpu = { T, S, tier, caps, renderer: { compute() {}, getDrawingBufferSize: (v) => v.set(1280, 800) }, render() {} };
  const layers = createLayers(gpu, { seed: 1 });
  return { T, base: layers.ctx };
}

/** A real atmosphere layer over a real context: the table is the real one, `asked` forces a name. */
function realLayer(base, kind, asked) {
  const ctx = Object.create(base);
  ctx.world = { kind };
  const layer = atmosphereLayer(ctx, { asked });
  return { ctx, layer };
}

const KINDS_BUILT = Object.freeze({ snow: 1, ash: 2, sandstorm: 1 });

await okLater('each_weather_kind_is_one_instanced_draw_for_each_particle_kind_and_its_extras_come_with_the_effects', async () => {
  const { base } = await realContext();
  for (const [name, want] of Object.entries(KINDS_BUILT)) {
    const effects = {};
    const glows = {};
    for (const wfx of [true, false]) {
      const stage = Object.create(base);
      const scratch = base.atmo.scratch();
      scratch.wfx = wfx;
      scratch.held = [];
      stage.atmo = scratch;
      const module = KINDS[name]();
      module.build(stage, 4.4);
      const meshes = [...scratch.root.children];
      effects[wfx] = meshes.length;
      glows[wfx] = meshes.find((m) => m.userData.glow !== undefined)?.userData.glow;
      const draws = meshes.filter((m) => m.isInstancedMesh);
      // every particle kind is one instanced mesh (ash has two: its flecks and its embers)
      assert.equal(draws.length, name === 'ash' ? 2 : 1, `${name}: one instanced draw for each particle kind`);
      for (const m of draws) assert.ok(m.count >= 80 && m.count <= 3400, `${name}: ${m.count} instances`);
      module.dispose(stage);
    }
    assert.equal(effects[true], want, `${name} with the effects: ${want} objects`);
    if (name === 'ash') assert.deepEqual(glows, { true: true, false: false }, 'the embers glow only with the effects, and are there without');
    assert.equal(effects[false], want, `${name} without them`);
    const m = KINDS[name]();
    assert.equal(m.extras, name !== 'snow', `${name}: extras`);
  }
});

await okLater('the_counts_follow_the_tier_and_a_build_never_shares_a_geometry_or_material_with_another', async () => {
  for (const tier of ['webgpu', 'webgl2']) {
    const { base } = await realContext(tier);
    const counts = {};
    const seen = new Set();
    for (const name of Object.keys(KINDS_BUILT)) {
      for (let round = 0; round < 2; round++) {
        const stage = Object.create(base);
        stage.atmo = base.atmo.scratch();
        stage.atmo.held = [];
        stage.gpu = { ...base.gpu, tier };
        const module = KINDS[name]();
        module.build(stage, 2 + round);
        for (const mesh of stage.atmo.root.children) {
          assert.ok(!seen.has(mesh.geometry) && !seen.has(mesh.material), `${name}: nothing shared with an earlier build`);
          seen.add(mesh.geometry);
          seen.add(mesh.material);
          if (mesh.isInstancedMesh && round === 0) counts[`${name}${mesh.count}`] = mesh.count;
        }
        module.dispose(stage);
      }
    }
    assert.ok(Object.keys(counts).length >= 4, `${tier}: counts ${JSON.stringify(counts)}`);
  }
  const wgl = await realContext('webgl2');
  const gpu2 = await realContext('webgpu');
  const countOfKind = (base, tier, name) => {
    const stage = Object.create(base);
    stage.atmo = base.atmo.scratch();
    stage.atmo.held = [];
    stage.gpu = { ...base.gpu, tier };
    const module = KINDS[name]();
    module.build(stage, 1);
    const n = stage.atmo.root.children.find((m) => m.isInstancedMesh).count;
    module.dispose(stage);
    return n;
  };
  for (const name of Object.keys(KINDS_BUILT)) {
    assert.ok(countOfKind(wgl.base, 'webgl2', name) < countOfKind(gpu2.base, 'webgpu', name), `${name}: fewer on WebGL2`);
  }
});

await okLater('a_weather_kind_made_ahead_hands_every_free_back_and_a_live_one_frees_at_once_each_owner_its_own', async () => {
  const { base } = await realContext();
  const count = new Map();
  const spy = (o) => {
    for (const r of [o.geometry, o.material, o]) {
      const was = r.dispose?.bind(r);
      r.dispose = () => { count.set(r, (count.get(r) ?? 0) + 1); was?.(); };
    }
  };
  for (const name of Object.keys(KINDS_BUILT)) {
    const make = (held) => {
      const stage = Object.create(base);
      const scratch = base.atmo.scratch();
      scratch.held = held;
      scratch.wfx = true;
      stage.atmo = scratch;
      const module = KINDS[name]();
      module.build(stage, 3.3);
      const meshes = [...scratch.root.children];
      meshes.forEach(spy);
      return { stage, module, meshes, scratch };
    };
    const live = make(null);
    const held = [];
    const ahead = make(held);
    ahead.module.dispose(ahead.stage);
    assert.equal(held.length, ahead.meshes.length * 3, `${name}: a build made ahead hands back each geometry, material and render object`);
    for (const m of ahead.meshes) assert.ok(held.includes(m.geometry) && held.includes(m.material) && held.includes(m), `${name}: its own objects`);
    for (const m of live.meshes) assert.ok(!held.includes(m.geometry) && !held.includes(m.material) && !held.includes(m), `${name}: none of the live module's`);
    assert.equal([...count.values()].reduce((a, b) => a + b, 0), 0, `${name}: a build made ahead frees nothing itself, and the live module is untouched`);
    assert.equal(ahead.scratch.root.children.length, 0);
    live.module.dispose(live.stage);
    for (const m of live.meshes) assert.ok((count.get(m.geometry) ?? 0) === 1 && (count.get(m.material) ?? 0) === 1, `${name}: the live module frees each of its own once`);
    for (const m of ahead.meshes) assert.equal(count.get(m.geometry) ?? 0, 0, `${name}: still not the one made ahead`);
    count.clear();
  }
});

await okLater('the_real_atmosphere_record_makes_each_weather_kind_ahead_and_the_take_adopts_it_but_a_still_never_does', async () => {
  const { base } = await realContext();
  const frame = { dt: 0.05, u: { light: 1, loud: 0.5 }, director: { groove: { energy: 0.5 }, sections: 1, bpm: 120 }, events: [], looping: true, budget: { wfx: true }, cam: { x: 0, y: 5, z: 0, lookX: 0, lookY: 4, lookZ: -10 } };
  for (const name of Object.keys(KINDS_BUILT)) {
    const { ctx, layer } = realLayer(base, 'ground', name);
    layer.update(frame);
    // made ahead, on the real record
    const ahead = ctx.atmo.prepare('ground', 7, frame);
    assert.ok(ahead && ahead.name === name, `${name}: the real record makes it ahead`);
    const made = [...ahead.root.children];
    const freed = { n: 0 };
    for (const m of made) for (const o of [m.geometry, m.material, m]) { const d = o.dispose.bind(o); o.dispose = () => { freed.n++; d(); }; }
    assert.ok(made.length >= 1 && ctx.atmo.root.children.length === 0, `${name}: in its own scratch group, not the live one`);
    // a still of that seed never adopts it: it builds its own
    layer.build(7, true);
    const own = [...ctx.atmo.root.children];
    assert.ok(own.length === made.length && own.every((m) => !made.includes(m)), `${name}: a still builds its own objects`);
    assert.equal(freed.n, 0, `${name}: and leaves the prepare whole (nothing of it disposed)`);
    // the live build takes it: the same objects, nothing built
    layer.build(7);
    const live = [...ctx.atmo.root.children];
    assert.equal(live.length, made.length, `${name}: the take has no more objects than the prepare`);
    assert.ok(live.every((m, i) => m === made[i]), `${name}: the take adopts the module made ahead (same objects, nothing built again)`);
    assert.equal(ctx.atmo.name, name);
    assert.deepEqual(ahead.release(), [], `${name}: a taken prepare hands nothing back`);
    layer.update(frame);
    layer.dispose();
    assert.equal(ctx.atmo.root.children.length, 0, `${name}: freed with the visit`);
  }
});

await okLater('a_dropped_weather_prepare_frees_only_its_own_objects', async () => {
  const { base } = await realContext();
  const frame = { dt: 0.05, u: { light: 1, loud: 0.5 }, director: { groove: { energy: 0.5 }, sections: 1, bpm: 120 }, events: [], looping: true, budget: { wfx: true }, cam: { x: 0, y: 5, z: 0, lookX: 0, lookY: 4, lookZ: -10 } };
  for (const name of Object.keys(KINDS_BUILT)) {
    // another atmosphere on show, this one made ahead for the next visit
    const { ctx, layer } = realLayer(base, 'ground', name === 'ash' ? 'snow' : 'ash');
    layer.update(frame);
    layer.build(3);
    layer.force(name);
    const live = [...ctx.atmo.root.children];
    const was = new Map();
    for (const m of live) for (const r of [m.geometry, m.material, m]) { const d = r.dispose.bind(r); r.dispose = () => { was.set(r, (was.get(r) ?? 0) + 1); d(); }; }
    const ahead = ctx.atmo.prepare('ground', 9, frame);
    assert.ok(ahead, `${name}: made ahead`);
    const mine = [...ahead.root.children];
    const back = ahead.release();
    assert.equal(back.length, mine.length * 3, `${name}: it hands back its own geometry, material and render object each`);
    for (const m of mine) assert.ok(back.includes(m.geometry) && back.includes(m.material) && back.includes(m), `${name}: its own`);
    for (const m of live) assert.ok(!back.includes(m.geometry) && !back.includes(m.material) && !back.includes(m), `${name}: not one of the live module's`);
    assert.equal(was.size, 0, `${name}: nothing of the live module was freed by the drop`);
    assert.deepEqual([...ctx.atmo.root.children], live, `${name}: the live group is whole`);
    layer.dispose();
  }
});

await okLater('a_weather_kind_updates_without_allocating_and_follows_the_roll_in', async () => {
  const { base } = await realContext();
  const frame = { dt: 0.05, u: { light: 1, loud: 0.5 }, director: { groove: { energy: 0.5 }, sections: 1, bpm: 120 }, events: [], looping: true, budget: { wfx: true }, cam: { x: 0, y: 5, z: 0, lookX: 0, lookY: 4, lookZ: -10 } };
  for (const name of Object.keys(KINDS_BUILT)) {
    const stage = Object.create(base);
    const scratch = base.atmo.scratch();
    scratch.wfx = true;
    stage.atmo = scratch;
    const module = KINDS[name]();
    module.build(stage, 1.5);
    const rate = (k) => {
      module.update(stage, frame, k);
      return scratch.k;
    };
    assert.equal(rate(0.4), 0.4, `${name}: the record carries the roll-in`);
    assert.equal(rate(1), 1);
    // the heap after the engine has warmed the update up: the smallest growth of four runs (a collection may fall in one).
    // It guards growth beyond V8's boxing of the double stores into uniform and colour fields (about 0.5 MB in 4000 updates);
    // it does not see one small literal a step
    for (let i = 0; i < 3000; i++) module.update(stage, frame, 1);
    let least = Infinity;
    for (let run = 0; run < 4; run++) {
      const before = process.memoryUsage().heapUsed;
      for (let i = 0; i < 4000; i++) module.update(stage, frame, 1);
      least = Math.min(least, process.memoryUsage().heapUsed - before);
    }
    assert.ok(least < 0.8e6, `${name}: 4000 updates grew the heap by ${(least / 1e6).toFixed(2)} MB`);
    module.dispose(stage);
    module.update(stage, frame, 1);
  }
});

await okLater('the_sandstorm_shimmers_the_picture_through_a_hook_that_exists_only_with_the_effects', async () => {
  const { base } = await realContext();
  const { S, T } = base;
  const { composeHook } = await import('../../../bins/svolderd/web/themes/voidgarden/tsl/atmosphere.js');
  const identity = base.atmo.identity;
  const made = (wfx, rolled = false) => {
    const stage = Object.create(base);
    const scratch = base.atmo.scratch();
    scratch.wfx = wfx;
    scratch.rolled = rolled;
    scratch.held = [];
    stage.atmo = scratch;
    const module = KINDS.sandstorm();
    module.build(stage, 3.3);
    return { stage, scratch, module };
  };
  const on = made(true);
  assert.notEqual(on.scratch.post, identity, 'with the effects the sandstorm sets a post hook');
  assert.equal(on.scratch.hooked('sandstorm').hook, on.scratch.post, 'the hook is the one made for the layer');
  for (const [label, off] of [['effects off', made(false)], ['rolled in', made(true, true)]]) {
    assert.equal(off.scratch.post, identity, `${label}: the body only`);
    off.module.dispose(off.stage);
  }
  // composed through the seam: with no world hook the picture is read once (displaced); with a world's hook it is handed null
  const reads = (world) => {
    const tex = S.texture(new T.Texture());
    let n = 0;
    const sample = tex.sample.bind(tex);
    tex.sample = (uv) => { n++; return sample(uv); };
    const out = composeHook(S, world, on.scratch.post, identity)(tex, S.float(0));
    assert.ok(out && out.isNode, 'the composed hook is a node');
    return n;
  };
  // the seam's own read of the picture (the colour it hands the hook) is dropped from the pass: only the hook's read is used
  assert.equal(reads(identity), 2, 'the seam\'s colour and the hook\'s one displaced read');
  {
    const tex = S.texture(new T.Texture());
    let n = 0;
    const sample = tex.sample.bind(tex);
    tex.sample = (uv) => { n++; return sample(uv); };
    const sentinel = S.vec4(0.1, 0.2, 0.3, 1);
    const out = on.scratch.post(sentinel, S.float(0), tex);
    assert.equal(n, 1, 'the hook reads the picture once');
    let reached = false;
    out.traverse((node) => { if (node === sentinel) reached = true; });
    assert.equal(reached, false, 'the pass never reads the colour the seam hands it: the seam\'s own read stays dead');
    let sees = false;
    S.add(sentinel, S.float(0)).traverse((node) => { if (node === sentinel) sees = true; });
    assert.ok(sees, 'the walk finds a node that is in a graph');
  }
  const mirrorLike = (tex) => S.vec4(tex.sample(S.screenUV.oneMinus()).rgb, 1);
  assert.equal(reads(mirrorLike), 1, 'with a world hook on, only what the world reads');
  // with tex null the hook is the identity on the colour
  const colour = S.vec4(0.2, 0.4, 0.6, 1);
  assert.equal(on.scratch.post(colour, S.float(0), null), colour, 'no picture: the colour unchanged');
  on.module.dispose(on.stage);
  assert.equal(on.scratch.post, identity, 'disposed: the pass is gone');
});

ok('rain_shows_in_about_one_world_in_seven_shown_and_its_density_rises_with_loudness_and_fades_with_the_roll_in', () => {
  const rain = (name) => name === 'storm' || name === 'neonrain';
  // per world SHOWN: the kinds in worldOf's own mix; a kind that never rains counts as dry
  let seen = 0;
  let total = 0;
  for (let seed = 1; seed <= 500; seed++) {
    for (let index = 0; index < 6; index++) { // the first six of each set
      const world = worldOf(seed, index).kind;
      for (const energy of [0.2, 0.5, 0.8]) {
        let name = pickAtmo(seed, 0, world, energy);
        if (!name && rollIn(seed, 1)) name = rollPick(seed, 1, world, energy);
        total++;
        if (rain(name)) seen++;
      }
    }
  }
  const share = seen / total;
  console.log(`  rain over ${total} worlds shown (worldOf's mix, dry kinds counted): ${share.toFixed(3)}`);
  assert.ok(share >= 0.11 && share <= 0.17, `rain shows in ${share.toFixed(3)} of the worlds shown (about 1 in 7)`);
  let last = -1;
  for (let loud = 0; loud <= 1.0001; loud += 0.05) {
    const a = rainAmount(1, loud);
    assert.ok(a >= last, `density rises with loudness (${loud})`);
    assert.ok(a >= RAIN_MIN - 1e-9 && a <= RAIN_MAX + 1e-9, `density ${a} stays in its band`);
    last = a;
  }
  assert.ok(rainAmount(1, 1) > rainAmount(1, 0) * 3, 'loud rain is much denser than quiet rain');
  assert.equal(rainAmount(0, 1), 0, 'faded out: no rain');
  assert.ok(rainAmount(0.5, 0.5) < rainAmount(1, 0.5) && rainAmount(0.5, 0.5) > 0, 'it fades in and out with the roll-in');
  assert.equal(rainAmount(1, -3), RAIN_MIN);
  assert.equal(rainAmount(1, 9), RAIN_MAX);
});

console.log(`${n} ok`);
