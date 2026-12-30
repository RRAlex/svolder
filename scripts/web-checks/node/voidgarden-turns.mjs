/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for what takes turns in a live set (themes/voidgarden/vj/turns.js, proto/places.js, scene-pick.js): one big
// show a scene and none again for some scenes; a drawn place is its seed's, is picked only where the page offers it, keeps to its share
// of the ground's visits and stays away a while; the neon mood never meets the sea; and over an hour of the real feed with the
// shows' own clocks no scene has two. Run: node voidgarden-turns.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { heardOf, songOf } from './fixtures/vj-songs.mjs';
import { cases } from './tally.mjs';

const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const { SHOWS, TURNS, createTurns, showOn } = await import(`${VG}vj/turns.js`);
const { KIND_PLACES, LAND_PLACES, PLACES, hostOfWorld, infoOf, isPlace, makePlace, placeOf, placesReady, loadPlaces } = await import(`${VG}proto/places.js`);
const { PICK, carriesOf, kindsOf, pickScene } = await import(`${VG}scene-pick.js`);
const { WORLD_KINDS, moduleOf, worldOf } = await import(`${VG}worlds/index.js`);
const { letIn } = await import(`${VG}proto/mix.js`);
const { createDirector } = await import(`${VG}director.js`);
const { NOT_AT_SEA, MOODS } = await import(`${VG}layers/sky-kinds.js`);
const { createMood } = await import(`${VG}layers/sky.js`);
const { createMemory } = await import(`${VG}vj/memory.js`);
const { createFeed } = await import(`${VG}scene-wire.js`);
const { createFold, foldInput } = await import(`${VG}layers/fold-plan.js`);

const { okLater: ok } = cases(process.argv[2]);
const NAMES = Object.keys(PLACES);

await ok('a_scene_has_one_show_and_it_stays_away_after', () => {
  const t = createTurns();
  assert.deepEqual(Object.keys(t.free), [...SHOWS]);
  assert.ok(SHOWS.every((s) => t.free[s]), 'a fresh set may have any');
  t.took('fold');
  t.took('lights');
  assert.equal(t.on, 'fold', 'the first keeps the scene');
  assert.ok(SHOWS.every((s) => !t.free[s]), 'and no other begins in it');
  t.scene('ink');
  assert.equal(t.on, 'ink', 'the show that brings a scene in is that scene\'s');
  assert.ok(SHOWS.every((s) => !t.free[s]));
  for (let i = 1; i <= TURNS.apart; i++) {
    t.scene();
    assert.equal(t.on, null);
    assert.equal(t.free.ink, i >= TURNS.apart, `the ink, ${i} scenes later`);
    assert.equal(t.free.zoom, true, 'another may begin');
  }
  t.took('no such show');
  assert.equal(t.on, null);
  assert.equal(showOn(null), null);
  assert.equal(showOn({ fold: { on: false }, coverLights: { up: true } }), 'lights');
  assert.equal(showOn({ coverLights: { up: false }, coverLand: { staged: true } }), 'cover');
  assert.equal(showOn({ fold: { on: true }, coverLights: { up: false } }), 'fold');
});

await ok('a_layers_show_waits_for_its_turn', () => {
  const input = {};
  const frame = { dt: 0.05, director: { beat: 0, bpm: 120 }, vj: {}, events: [], values: {}, live: {}, cues: {}, u: {} };
  assert.equal(foldInput({ ...frame, turns: { fold: true } }, input)?.busy ?? input.busy, false);
  assert.equal(foldInput({ ...frame, turns: { fold: false } }, input)?.busy ?? input.busy, true);
  assert.equal(foldInput(frame, input)?.busy ?? input.busy, false, 'with no turns kept (a still) it may');
});

await ok('a_drawn_place_is_its_seeds_and_stands_in_for_its_host', async () => {
  assert.equal(NAMES.length, 13);
  assert.ok(NAMES.every((k) => isPlace(k) && !WORLD_KINDS.includes(k) && WORLD_KINDS.includes(hostOfWorld(k))));
  assert.ok(WORLD_KINDS.every((k) => !isPlace(k) && hostOfWorld(k) === k));
  const seen = new Set();
  for (let seed = 0; seed < 200; seed++) {
    for (const kind of WORLD_KINDS) {
      const at = placeOf({ kind, seed });
      assert.deepEqual(at, placeOf({ kind, seed }), 'the same seed, the same place');
      assert.equal(at.seed, seed);
      assert.equal(hostOfWorld(at.kind), kind, 'a place of this world');
      seen.add(at.kind);
    }
  }
  assert.ok(NAMES.every((k) => seen.has(k)), 'every one is some seed\'s');
  for (let seed = 0.5; seed < 90; seed += 1.3) {
    const d = createDirector();
    d.state.seed = seed;
    assert.deepEqual(d.state.worldAt(0), { kind: 'ground', seed }, 'a page opens on the plain ground');
  }
  assert.ok(NAMES.every((k) => moduleOf(k).name === hostOfWorld(k)), 'the layers read the host');
  assert.ok(NAMES.every((k) => infoOf(k).off.includes('fold') && infoOf(k).off.includes('city') === !letIn('city', k)), 'no fold, and towers where the land has a place for them alone');
  assert.equal(makePlace('cave'), null, 'no module before its code is there');
  let found = 0;
  await loadPlaces(() => { found++; });
  assert.equal(found, 13);
  assert.deepEqual([...placesReady()].sort(), [...NAMES].sort());
  assert.ok(NAMES.every((k) => makePlace(k).name === hostOfWorld(k)));
});

await ok('what_never_changes_in_a_place_is_worked_out_in_steps_before_its_first_visit', async () => {
  const T = await import(`${VG}vendor/three.webgpu.js`);
  const { kitSteps } = await import(`${VG}proto/kit.js`);
  const { kindSteps } = await import(`${VG}proto/kind-kit.js`);
  let known = 0;
  for (const steps of [() => kitSteps(T), () => kindSteps(T), ...(await Promise.all(NAMES.map(async (name) => {
    const drawn = (await import(`${VG}proto/${PLACES[name] === 'ground' ? '' : 'kind-'}${name}.js`)).default;
    return drawn.steps ? () => drawn.steps(T) : null;
  }))).filter(Boolean)]) {
    let rests = 0;
    for (const it = steps(); !it.next().done;) rests++;
    assert.ok(rests >= 3, `${rests} rests`);
    // the second time all of it is there: only the rests between finished parts are left, and nothing is made again
    const was = globalThis.Float32Array;
    let made = 0;
    globalThis.Float32Array = class extends was { constructor(...a) { super(...a); if (this.length > 4000) made++; } };
    try { for (const it = steps(); !it.next().done;); } finally { globalThis.Float32Array = was; }
    assert.equal(made, 0, 'worked out once a page');
    known++;
  }
  assert.equal(known, 7, 'the two kits, the record, the columns, the instruments, the clock tower and the heaps of the clouds');
});

/** A walk of `n` picks, `places` on offer, none of the kinds `unready`: the scenes in order. */
const walk = (n, seed, places, unready = []) => {
  const d = createDirector();
  d.state.seed = seed;
  const memory = createMemory({});
  const see = (at, i) => { for (const [cat, item] of Object.entries({ kind: at.kind, ...kindsOf(at.seed) })) memory.see(`world:${cat}`, item, i * 30000); };
  let index = 0;
  const shown = [d.state.worldAt(0)];
  see(shown[0], 0);
  for (let i = 1; i <= n; i++) {
    index = pickScene({ worldAt: d.state.worldAt, from: index, shown: shown.slice(0, 4), memory, text: `${seed}:${i}`, places, unready });
    shown.unshift(d.state.worldAt(index));
    see(shown[0], i);
  }
  return shown.reverse();
};

await ok('a_place_is_picked_only_where_it_is_offered', () => {
  assert.ok(walk(300, 4.5, []).every((s) => !isPlace(s.kind)), 'with none on offer the worlds are the plain ones');
  const some = walk(400, 7.5, ['cave', 'waves']);
  assert.ok(some.every((s) => !isPlace(s.kind) || s.kind === 'cave' || s.kind === 'waves'));
  assert.ok(some.some((s) => s.kind === 'cave') && some.some((s) => s.kind === 'waves'));
});

await ok('a_scene_whose_layers_are_not_made_yet_is_not_picked_and_the_drawn_lands_stand_for_the_ground', () => {
  const away = ['ground', 'sky', 'space', 'underwater', 'tunnel', 'grid', 'mirror', 'data'];
  const some = walk(200, 6.5, NAMES, away).slice(1);
  assert.ok(some.every((s) => isPlace(s.kind)), 'only drawn places');
  assert.ok(new Set(some.map((s) => s.kind)).size === NAMES.length, 'all of them');
  assert.ok(some.some((s) => LAND_PLACES.includes(s.kind)) && some.some((s) => KIND_PLACES.includes(s.kind)));
  for (let i = 1; i < some.length; i++) assert.notEqual(some[i].kind, some[i - 1].kind);
  const plain = walk(200, 6.5, [], away.filter((k) => k !== 'space' && k !== 'sky')).slice(1);
  assert.ok(plain.every((s) => ['space', 'sky'].includes(s.kind)), 'with no drawn place here yet: the worlds that are made');
});

await ok('the_places_take_turns_and_the_ground_keeps_its_share', () => {
  const all = walk(1500, 3.5, NAMES);
  const plain = walk(1500, 3.5, []);
  const share = (list, f) => list.filter(f).length / list.length;
  const ground = (s) => hostOfWorld(s.kind) === 'ground';
  const land = share(all, ground);
  assert.ok(Math.abs(land - share(plain, ground)) < 0.05, `land visits ${land}, with no places ${share(plain, ground)}`);
  const drawn = share(all.filter(ground), (s) => isPlace(s.kind));
  assert.ok(Math.abs(drawn - 0.5) < 0.1, `${drawn} of the land visits are drawn lands`);
  const count = (k) => all.filter((s) => s.kind === k).length;
  const [few, many] = [Math.min(...LAND_PLACES.map(count)), Math.max(...LAND_PLACES.map(count))];
  assert.ok(few * 2 >= many, `the lands come evenly: ${few} to ${many}`);
  assert.ok(Math.min(...KIND_PLACES.map(count)) * 2 >= Math.max(...KIND_PLACES.map(count)));
  for (let i = 1; i < all.length; i++) {
    assert.notEqual(all[i].kind, all[i - 1].kind, 'no kind twice in a row');
    if (isPlace(all[i].kind)) assert.ok(!all.slice(Math.max(0, i - 3), i).some((s) => s.kind === all[i].kind), `${all[i].kind} again too soon`);
    assert.ok(!(hostOfWorld(all[i].kind) === 'underwater' && hostOfWorld(all[i - 1].kind) === 'underwater'), 'no sea after a sea');
  }
  console.log(`   land visits ${(100 * land).toFixed(0)} %, drawn ${(100 * drawn).toFixed(0)} % of them, each land ${few} to ${many} times in 1500 scenes`);
});

await ok('the_plain_worlds_carry_all_they_can', () => {
  const all = walk(1500, 5.5, NAMES).filter((s) => Object.hasOwn(PICK.carries, s.kind));
  const tally = {};
  for (const s of all) tally[carriesOf(s)] = (tally[carriesOf(s)] ?? 0) + 1;
  console.log('   ', JSON.stringify(tally));
  const hosts = all.filter((s) => s.kind !== 'sky');
  const blobs = hosts.filter((s) => carriesOf(s) === 'blobs').length / hosts.length;
  assert.ok(blobs > 0.35 && blobs < 0.6, `the liquid blobs have ${blobs} of the plain land and mirror visits`);
  for (const what of ['fold', 'lights', 'city', 'cover']) assert.ok(tally[what] / all.length > 0.05, `${what}: ${tally[what]} of ${all.length}`);
});

await ok('the_neon_mood_never_meets_the_sea', () => {
  const slug = MOODS.map((m) => m.slug ?? m.name);
  assert.ok(slug.includes(NOT_AT_SEA) || MOODS.some((m) => Object.values(m).includes(NOT_AT_SEA)), 'it is a mood');
  const index = MOODS.findIndex((m) => Object.values(m).includes(NOT_AT_SEA));
  const alone = [];
  for (let seed = 0; seed < 400; seed++) if (createMood({ seed }).index === index) alone.push(seed);
  assert.ok(alone.length > 5, 'some seeds draw it');
  for (const seed of alone) assert.notEqual(createMood({ seed, without: NOT_AT_SEA }).index, index, `seed ${seed}`);
  const seas = [1.5, 2.5, 3.5].flatMap((s) => walk(500, s, NAMES)).filter((s) => hostOfWorld(s.kind) === 'underwater');
  assert.ok(seas.length > 50);
  assert.equal(seas.filter((s) => createMood({ seed: s.seed }).index === index).length, 0, 'nor is such a sea picked');
});

await ok('a_new_tracks_first_world_is_made_through_the_fade_and_the_black_waits_for_it', () => {
  let drawn = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const feed = createFeed({});
    feed.director.state.seed = seed * 7.3;
    feed.director.state.places = NAMES;
    const song = songOf('edm', { seed, bars: 48 });
    let asked = null; // the last the host was told to hold
    let change = null;
    let waited = 0;
    let holding = false;
    for (const step of song.steps(30)) {
      if (change === null && step.t > 20 && !feed.director.state.trackFade) feed.director.track(`next ${seed}`, 'a');
      const events = feed.director.step(step.dt, { ...heardOf(step), holdBuild: holding });
      const d = feed.director.state;
      feed.vj.step(step.dt, {
        director: d, values: step.values, events, level: 1, afford: { drift: 1, vjfx: true }, wallMs: step.t * 1000,
        ink: { ready: true, busy: false, lost: false }, jump: (i, c, k) => feed.director.jump(i, c, events, k),
      });
      for (const e of events) {
        if (e.type === 'vj-prepare') asked = e;
        if (e.type === 'reseed' && !e.jump && change === null && step.t > 20) {
          change = { kind: d.worldKind, seed: d.seed, asked };
          holding = true;
        }
      }
      if (holding) {
        assert.ok(d.fade < 0.1, 'the old world does not come back up');
        assert.deepEqual([asked.kind, asked.seed], [change.kind, change.seed], 'nothing lets go of the world that is waited for');
        if (++waited > 30) holding = false;
      } else if (change && step.t > 30) {
        assert.equal(d.fade, 1, 'then the new one does');
        break;
      }
    }
    assert.ok(change?.asked, 'a world was made ahead');
    assert.deepEqual([change.asked.kind, change.asked.seed], [change.kind, change.seed], 'the one that is shown');
    if (isPlace(change.kind)) drawn++;
  }
  assert.ok(drawn > 0, 'some of them are drawn places');
});

await ok('no_scene_of_a_live_hour_has_two_shows', () => {
  const feed = createFeed({});
  feed.director.state.seed = 21.5;
  feed.director.state.places = NAMES;
  const fold = createFold();
  const input = {};
  const scenes = [];
  let shown = null;
  let was = false;
  let T = 0;
  const begin = (d) => {
    const by = feed.vj.V.warp.kind;
    scenes.push({ kind: d.worldKind, shows: [], from: by === 'zoom' || by === 'ink' ? by : null, folds: d.worldKind === 'ground' && scenes.length % 2 === 0 });
    fold.cut();
    was = false;
  };
  for (let track = 0; T < 3600; track++) {
    const song = songOf(['edm', 'dense', 'edm'][track % 3], { seed: 60 + track });
    if (track) feed.director.track(`t${track}`, 'a');
    for (const step of song.steps(20)) {
      const events = feed.director.step(step.dt, heardOf(step, T + step.t));
      const d = feed.director.state;
      if (d.seed !== shown) { shown = d.seed; feed.vj.reseed(d.seed, d.worldKind); begin(d); }
      const here = scenes[scenes.length - 1];
      feed.vj.step(step.dt, {
        director: d, values: step.values, events, level: 1, afford: { drift: 1, vjfx: true }, wallMs: (T + step.t) * 1000,
        keep: fold.state.owns === true, busy: false, show: fold.state.on ? 'fold' : null, ink: { ready: true, busy: false, lost: false },
        jump: (i, c, k) => feed.director.jump(i, c, events, k),
      });
      if (here.folds) {
        // (every other plain ground has room for a fold: many more than the seeds give, so the turns are pressed)
        foldInput({ dt: step.dt, director: d, vj: feed.vj.V, events, turns: feed.vj.shows.free, values: step.values, live: {}, cues: {}, u: { loud: 0.5 } }, input);
        Object.assign(input, { ok: true, quiet: false, level: 1 });
        fold.step(input);
        if (fold.state.on && !was) here.shows.push('fold');
        was = fold.state.on;
      }
      for (const e of events) if (e.type === 'vj-warp' && (e.kind === 'ink' || e.kind === 'zoom')) here.shows.push(e.kind);
    }
    T += song.seconds;
  }
  const last = {};
  const tally = {};
  scenes.forEach((s, i) => {
    assert.ok(s.shows.length <= 1, `scene ${i} (${s.kind}) has ${s.shows}`);
    if (s.from) assert.equal(s.shows.length, 0, `scene ${i} was brought in by the ${s.from} and has the ${s.shows}`);
    for (const x of s.shows) {
      assert.ok(!(i - last[x] < TURNS.apart), `the ${x} again after ${i - last[x]} scenes`);
      last[x] = i;
      tally[x] = (tally[x] ?? 0) + 1;
    }
  });
  console.log(`   ${scenes.length} scenes`, JSON.stringify(tally));
  assert.ok(tally.fold && tally.ink && tally.zoom, 'the hour has all three');
});
