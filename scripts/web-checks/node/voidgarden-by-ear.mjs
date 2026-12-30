// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// What the music decides of the choices a scene, a rush or a passage makes (themes/voidgarden/by-ear.js): two songs that differ in the one thing a choice
// goes by get different ones, and what else is heard changes nothing; a song that goes on alike still goes through them all and none comes twice
// running; the side is the louder one; while the song is not known, and in a still, the seed chooses.
//
// Usage: node scripts/web-checks/node/voidgarden-by-ear.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { cases } from './tally.mjs';

globalThis.location ??= { search: '' };
const load = (path) => import(`../../../bins/svolderd/web/themes/voidgarden/${path}`);
const { EAR, along, chosen, createLean, createTurns, heardOf, sideOf } = await load('by-ear.js');
const { MEASURES, MOOD } = await load('proto/mood.js');
const { createMemory, recaller } = await load('vj/memory.js');
const { HOWS, HOWS_BY_DRUMS } = await load('flight-gait.js');
const { TURNS, TURNS_BY_BASS, createAcro } = await load('flight-acro.js');
const { GRID_BY_DRUMS, GRID_SCHEMES, MOOD_NAMES, SEA_BY_SOUND, visitPick } = await load('worlds/looks.js');
const { TRIPS, TRIPS_BY_SOUND, createWays, tripAt, tripOf } = await load('layers/sky-kinds.js');
const { PLAY_SHAPES, PLAY_STYLES, SHAPES_BY_DRUMS, STYLES_BY_SOUND, createLensPlay, lookOf } = await load('layers/lens-rhythm.js');
const { CENTRES, centreAt, createCentreCue, pickCentre } = await load('layers/centre.js');
const { COVER_LAND, pickCoverLand } = await load('layers/cover-land-plan.js');
const { sunDirection } = await load('layers/sky.js');
const { createRig } = await load('motion.js');
const { ok } = cases(process.argv[2]);

/** What is heard, every measure in the middle but those of `more`. */
const places = (more = {}) => ({ ...Object.fromEntries(MEASURES.map((name) => [name, 0.5])), sure: 1, key: 1, ...more });
/** A song heard so. */
const songOf = (more = {}) => ({ heard: places(more) });
/** The VJ's side of a pick, with a memory of its own. */
function vjOf(heard, side = 0) {
  const memory = createMemory();
  let now = 1e12;
  return {
    fresh: (cat, ranked, fit) => memory.pick(cat, ranked, (now += 1e4), fit), seen: (cat, item) => memory.see(cat, item, now), heard: () => heard, leans: () => side,
  };
}
const others = (measure) => MEASURES.filter((name) => name !== measure);

/** The first choice of `pick(heard, seed)` over many seeds, for a little and for a lot of `measure`; nothing else that is heard may change it. */
function follows(measure, row, pick) {
  for (let seed = 1; seed <= 60; seed++) {
    const [low, high] = [0.03, 0.97].map((v) => pick(places({ [measure]: v }), seed));
    assert.ok(row.indexOf(low) < row.length / 3 && row.indexOf(high) >= (2 * row.length) / 3 - 1e-9, `seed ${seed}: little ${measure} ${low}, much ${high}`);
    for (const other of others(measure)) for (const v of [0.03, 0.97]) assert.equal(pick(places({ [measure]: 0.03, [other]: v }), seed), low, `${other} changes what goes by ${measure}`);
  }
}

ok('every_row_holds_the_names_there_are', () => {
  for (const [row, names] of [[HOWS_BY_DRUMS, HOWS], [TURNS_BY_BASS, TURNS], [GRID_BY_DRUMS.row, GRID_SCHEMES.map((x) => x.name)], [SEA_BY_SOUND.row, MOOD_NAMES],
    [TRIPS_BY_SOUND, Object.keys(TRIPS)], [STYLES_BY_SOUND, PLAY_STYLES], [SHAPES_BY_DRUMS, new Set(PLAY_SHAPES)]]) assert.deepEqual([...row].sort(), [...names].sort());
  for (const measure of [GRID_BY_DRUMS.measure, SEA_BY_SOUND.measure]) assert.ok(MEASURES.includes(measure));
});

ok('a_song_that_goes_on_alike_goes_through_them_all_and_none_comes_twice_running', () => {
  for (let count = 2; count <= 11; count++) {
    const row = Array.from({ length: count }, (_, i) => `n${i}`);
    for (const at of [0, 0.3, 0.5, 1]) {
      const turns = createTurns();
      const shown = [];
      for (let i = 0; i < 300; i++) {
        const name = chosen(row.map((_, k) => row[(k * 1 + i * 7) % count]), along(row, at), (n) => turns.since('x', n));
        turns.see('x', name);
        assert.notEqual(name, shown.at(-1), `${count} names, ${at}: ${name} twice running`);
        shown.push(name);
      }
      for (const name of row) {
        let wait = 0;
        for (const [i, s] of shown.entries()) { wait = s === name ? 0 : wait + 1; assert.ok(wait <= 24, `${count} names at ${at}: ${name} not shown for ${wait} picks (at ${i})`); }
      }
      const near = row.filter((_, i) => Math.abs((i + 0.5) / count - at) <= 0.34).length;
      const got = shown.filter((s) => Math.abs((row.indexOf(s) + 0.5) / count - at) <= 0.34).length / shown.length;
      if (count > 4) assert.ok(got > near / count, `${count} names at ${at}: those near it have ${got}, by chance ${near / count}`);
    }
  }
});

ok('the_seed_parts_what_fits_alike_and_nothing_else', () => {
  const row = ['a', 'b', 'c', 'd'];
  const fresh = () => 1;
  assert.equal(chosen(['c', 'b', 'a', 'd'], along(row, 0.5), fresh), 'c', 'two as near: the seed\'s first');
  assert.equal(chosen(['b', 'c', 'a', 'd'], along(row, 0.5), fresh), 'b');
  for (const order of [row, [...row].reverse()]) assert.equal(chosen(order, along(row, 0.99), fresh), 'd', 'one that is much nearer is taken whatever the seed says');
  assert.ok(EAR.alike < 0.25);
});

ok('a_memory_kept_over_a_page_load_knows_what_was_shown_last', () => {
  const box = new Map();
  const store = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) };
  const one = createMemory({ store });
  for (const [i, name] of ['a', 'b', 'c'].entries()) one.see('look', name, 1e12 + i * 1e3);
  one.save();
  const two = createMemory({ store });
  two.load();
  const row = ['a', 'b', 'c'];
  for (const at of [0, 0.5, 1]) assert.notEqual(two.pick('look', row, 1e12 + 5e3, along(row, at)), 'c', 'what the page before showed last');
  assert.equal(two.pick('look', row, 1e12 + 5e3), 'a', 'with nothing heard the one shown longest ago, as ever');
});

ok('the_side_is_the_one_louder_than_the_song_usually_has_it', () => {
  const lean = createLean();
  const play = (seconds, l, r) => { for (let i = 0; i < seconds * 30; i++) lean.step(1 / 30, l, r); return lean.side; };
  assert.equal(lean.side, 0);
  assert.equal(play(20, 0.5, 0.5), 0, 'the same on both sides');
  assert.equal(play(4, 0.4, 0.5), 1, 'the right is louder');
  play(30, 0.5, 0.5);
  assert.equal(play(4, 0.5, 0.4), -1, 'the left is');
  assert.equal(play(400, 0.5, 0.4), 0, 'a song that always leans has that as its middle');
  assert.equal(play(4, 0.5, 0.5), 1, 'and even sound then leans the other way');
  lean.forget();
  assert.equal(play(10, 0, 0), 0, 'silence has no side');
  const seeds = Array.from({ length: 400 }, (_, i) => sideOf(0, `s:${i}`));
  assert.ok(Math.abs(seeds.reduce((a, b) => a + b, 0)) < 60, 'the seed on a tie, each side about as often');
  for (let i = 0; i < 40; i++) for (const side of [-1, 1]) assert.equal(sideOf(side, `s:${i}`), side);
});

ok('nothing_is_said_of_a_song_before_it_is_known', () => {
  assert.equal(heardOf(null, 3), null);
  assert.equal(heardOf({ heard: places({ sure: MOOD.known - 0.01 }) }, 3), null);
  const known = heardOf({ heard: places({ sure: MOOD.known, dense: 1, bright: 0 }) }, 3);
  assert.ok(known.dense === 1 && known.bright === 0);
});

/** The first figure of a song at 120, in the rush after 50 bars, and the way it has rolled seven beats in (`over` goes up first). */
function figureOf(vj, seed, offers) {
  const acro = createAcro({});
  let began = null;
  for (let i = 1; i < 60 * 160; i++) {
    const beat = i / 30;
    const downbeat = Math.floor(beat / 4) !== Math.floor((beat - 1 / 30) / 4);
    const on = beat >= 200;
    acro.step(1 / 60, {
      downbeat, beat, bpm: 120, heat: 0.9, gait: { gait: on ? 'rush' : 'cruise', opened: on && downbeat && beat < 204, count: on ? 5 : 4, left: 12, why: 'drop' },
      full: true, gone: false, busy: false, offers, bend: 0, sceneLeft: 24, seed, restart: false, vj,
    });
    if (acro.name !== null) began ??= beat;
    if (began !== null && beat >= began + 7) return { name: acro.name, roll: acro.roll };
  }
  return { name: null, roll: 0 };
}

ok('a_figure_goes_by_how_long_the_bass_holds_and_over_to_the_louder_side', () => {
  // (the first peak is flown on its back, whatever is heard: without that one the others are asked for)
  const offers = ['over', 'helix'];
  const got = [0.03, 0.97].map((hum) => new Set(Array.from({ length: 30 }, (_, seed) => figureOf(vjOf(places({ hum })), seed, offers).name)));
  assert.deepEqual(got.map((x) => [...x]), [['over'], ['helix']]);
  for (let seed = 0; seed < 30; seed++) {
    // (a camera rolled by a positive angle has gone over to the left)
    assert.ok(figureOf(vjOf(places(), 1), seed, offers).roll < 0, 'the right is louder: over to the right');
    assert.ok(figureOf(vjOf(places(), -1), seed, offers).roll > 0, 'the left is');
  }
});

/** A song at 120 with a drop after 20 bars, flown: how its first rush is flown, and where the view points from step to step of it (radians, to the right). */
function rushOf(heard, side, seed, how = null) {
  const vj = vjOf(heard, side);
  if (how) vj.fresh = (cat, ranked) => (cat === 'rush' ? how : ranked[0]);
  const rig = createRig({ seed, force: { shot: null, cut: false, turn: 'off' } });
  const V = {
    ...vj, part: 'groove', tension: 0, moment: { kind: null }, hit: { kind: null }, warp: { kind: null }, journey: { kind: null }, drift: { on: false }, room: null, tokens: 3,
  };
  let first = null;
  const points = [];
  for (let i = 0; i < 30 * 50; i++) {
    const beat = i / 15;
    const events = i % 15 === 0 ? [{ type: 'beat', beat, bpm: 120 }, { type: 'kick', amp: 1 }] : [];
    if (i === 30 * 40) events.push({ type: 'section', section: 'drop' });
    rig.step(1 / 30, {
      motion: 'full', aspect: 1.6, features: { loud: 0.8, bass: 0.8, mid: 0.5, high: 0.5, l: 0.8, r: 0.8, width: 0.5, flux: 0.5, cent: 0.5, flat: 0.2 }, cues: {},
      director: { section: i >= 30 * 40 ? 'drop' : 'groove', beat, bpm: 120, sections: i >= 30 * 40 ? 1 : 0, groove: { energy: 0.8, dance: 0.8 }, seed }, events, vj: V,
    });
    first ??= rig.fly().how;
    const { cam } = rig;
    if (first && how) points.push(Math.atan2(cam.lookX - cam.x, cam.z - cam.lookZ));
    else if (first) break;
  }
  return { how: first, points };
}

ok('a_rush_is_flown_by_how_many_drums_fall_and_looks_to_the_louder_side_first', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const [few, many] = [0.03, 0.97].map((dense) => rushOf(places({ dense }), 0, seed).how);
    assert.ok(HOWS_BY_DRUMS.indexOf(few) <= 1 && HOWS_BY_DRUMS.indexOf(many) >= 5, `seed ${seed}: few drums ${few}, many ${many}`);
    // (the way winds: what one flight looks more to the right than the other, which has the other side louder)
    const [right, left] = [1, -1].map((side) => rushOf(places(), side, seed, 'aside').points);
    const apart = right.map((x, i) => x - left[i]).find((x) => Math.abs(x) > 0.2);
    assert.ok(apart > 0, `seed ${seed}: ${apart}`);
  }
});

ok('the_seas_mood_goes_by_how_bright_the_sound_is_and_the_grids_scheme_by_the_drums', () => {
  let now = 1e12;
  const ctxOf = (heard, more = {}) => ({ recall: recaller(createMemory(), () => (now += 1e4)), score: { heard }, world: { kind: 'x' }, ...more });
  // (a mood is told in the features' own numbers: 0 and 1 are the ends of both)
  const pick = (cat, names, by) => (heard, seed) => visitPick(ctxOf({ ...heard, [by.measure]: Math.round(heard[by.measure]) }), cat, names, seed, 'none:', by);
  follows('bright', SEA_BY_SOUND.row, pick('look:sea', MOOD_NAMES, SEA_BY_SOUND));
  follows('dense', GRID_BY_DRUMS.row, pick('look:grid', GRID_SCHEMES.map((x) => x.name), GRID_BY_DRUMS));
  // a visit made ahead and the one that follows agree, though the music is another by then; a still has the seed's
  for (let seed = 1; seed <= 40; seed++) {
    const ctx = ctxOf(places({ bright: 0 }), { world: { kind: 'prepared' } });
    const ahead = visitPick(ctx, 'look:sea', MOOD_NAMES, seed, 'none:', SEA_BY_SOUND);
    ctx.world.kind = 'x';
    ctx.score = songOf({ bright: 1 });
    assert.equal(visitPick(ctx, 'look:sea', MOOD_NAMES, seed, 'none:', SEA_BY_SOUND), ahead);
    const still = [0, 1].map((bright) => visitPick(ctxOf(places({ bright }), { still: true }), 'look:sea', MOOD_NAMES, seed, 'none:', SEA_BY_SOUND));
    assert.equal(still[0], still[1]);
  }
});

ok('the_suns_way_goes_by_how_bright_the_sound_is_and_comes_from_the_louder_side', () => {
  let now = 1e12;
  const ctxOf = (heard) => ({ recall: recaller(createMemory(), () => (now += 1e4)), score: heard && { heard } });
  follows('bright', TRIPS_BY_SOUND, (heard, seed) => createWays(ctxOf({ ...heard, bright: Math.round(heard.bright) }))({ seed, part: 0, trip: tripOf(0, 0) }, true, 0).name);
  for (let seed = 1; seed <= 40; seed++) {
    for (const side of [1, -1]) {
      for (const bright of [0, 0.3, 0.45, 0.6, 1]) {
        const trip = createWays(ctxOf(places({ bright })))({ seed, part: 0, trip: null }, true, side);
        const at = tripAt(trip, 17, [0, 0, 0, 0, 0, 0]);
        if (trip.name !== 'still') assert.equal(Math.sign(sunDirection(0, at[0], 0.2)[0]), side, `${trip.name}: the sun on the side ${side}`);
      }
    }
    // a visit's parts: never the same twice running, also where the song is known from the third on or forgotten again
    const ctx = ctxOf(null);
    const ways = createWays(ctx);
    const light = { seed, part: 0, trip: null };
    for (; light.part < 40; light.part++) {
      ctx.score = light.part % 7 > 2 ? songOf({ bright: (seed % 5) / 4 }) : null;
      const trip = ways(light, true, 0);
      if (light.part > 0) assert.notEqual(trip.name, light.trip.name, `seed ${seed} part ${light.part}`);
      light.trip = trip;
    }
    // the scene that is coming is shown in the light it then has, whatever the music does in between
    const both = createWays(ctx);
    ctx.score = songOf({ bright: 0 });
    const shown = both({ seed, part: 0, trip: null }, false, 1);
    ctx.score = songOf({ bright: 1 });
    both({ seed: seed + 1000, part: 3, trip: tripOf(seed, 2) }, true, -1);
    assert.deepEqual(both({ seed, part: 0, trip: null }, true, -1), shown);
    assert.deepEqual(both({ seed, part: 0, trip: null, still: true }, true, -1), tripOf(seed, 0), 'a still has the seed\'s');
  }
});

ok('a_passages_lens_goes_by_the_sound_and_its_shapes_by_the_drums', () => {
  const look = (heard, seed, detail = 1) => lookOf(seed, 3, detail, { heard, turns: createTurns() });
  follows('bright', STYLES_BY_SOUND, (heard, seed) => look(heard, seed)[0].style);
  follows('dense', SHAPES_BY_DRUMS, (heard, seed) => look(heard, seed)[0].shape);
  for (let seed = 1; seed <= 200; seed++) {
    const [a, b, c] = look(places({ dense: (seed % 11) / 10, bright: (seed % 7) / 6 }), seed);
    assert.ok(a.shape === b.shape && c.shape !== a.shape && a.style === c.style);
    assert.ok(!['kaleidoscope', 'mirror'].includes(look(places({ bright: (seed % 11) / 10 }), seed, 0.2)[0].style), 'no fold of a scene with nothing in it');
    const [x, y, z] = lookOf(seed, 3);
    assert.deepEqual([a.cx, b.cx, c.r], [x.cx, y.cx, z.r], 'the places are the song\'s own');
  }
});

ok('the_centre_piece_is_what_leads_the_music_and_the_sphere_while_nothing_does', () => {
  const lead = { ribbon: 'tune', monolith: 'bass', landbars: 'dense' };
  for (let seed = 1; seed <= 60; seed++) {
    assert.equal(pickCentre(seed, 0, 'ground', 'sphere', places()), 'sphere', 'nothing stands out');
    for (const [name, measure] of Object.entries(lead)) assert.equal(pickCentre(seed, 0, 'ground', 'sphere', places({ [measure]: 1 })), name);
    assert.notEqual(pickCentre(seed, 0, 'sky', 'sphere', places({ dense: 1 })), 'landbars', 'no land to raise');
    assert.notEqual(pickCentre(seed, 0, 'tunnel', 'sphere', places({ tune: 1 })), 'ribbon', 'no room to dance');
  }
  // whoever asks first decides, and it stands; the seed's where nothing is heard
  for (let seed = 5000; seed < 5040; seed++) {
    const first = centreAt(seed, 2, 'ground', () => places({ tune: 1 }));
    assert.equal(centreAt(seed, 2, 'ground', () => places({ bass: 1 })), first);
    assert.equal(centreAt(seed, 2, 'ground'), pickCentre(seed, 2, 'ground', centreAt(seed, 1, 'ground')), 'and what nobody hears for is the seed\'s');
    assert.equal(centreAt(seed + 100, 2, 'ground', () => null), pickCentre(seed + 100, 2, 'ground', centreAt(seed + 100, 1, 'ground')));
  }
  // a visit may begin in any section of the song: what leads there is what it shows
  for (let sections = 0; sections < 12; sections++) {
    for (const [i, [name, measure]] of Object.entries(lead).entries()) {
      const seed = 6000 + sections * 10 + i;
      assert.equal(centreAt(seed, sections, 'ground', () => places({ [measure]: 1 })), name, `section ${sections}`);
      for (let s = 0; s < sections; s++) assert.ok(CENTRES.includes(centreAt(seed, s, 'ground', () => null)));
    }
  }
  // a song that is one long tune shows the others too, visit after visit, and no alternative twice running
  const cue = createCentreCue();
  const shown = [];
  for (let visit = 0; visit < 200; visit++) {
    cue.step(7000 + visit, 0, 'ground', true, null, () => places({ tune: 1, bass: 0.1, dense: 0.1 }));
    shown.push(centreAt(7000 + visit, 0, 'ground', () => null));
    if (visit > 0 && shown[visit] !== 'sphere') assert.notEqual(shown[visit], shown[visit - 1]);
  }
  const share = Object.fromEntries(CENTRES.map((name) => [name, shown.filter((s) => s === name).length / shown.length]));
  assert.ok(share.ribbon > share.monolith && share.ribbon > share.landbars && share.monolith > 0.03 && share.landbars > 0.03, JSON.stringify(share));
});

ok('the_covers_landscape_stays_away_from_the_quietest_visits_alone', () => {
  for (let seed = 1; seed <= 60; seed++) {
    assert.equal(pickCoverLand(seed, places({ loud: 0.05 })), false);
    assert.equal(pickCoverLand(seed, places({ loud: 0.6 })), true);
    for (const other of others('loud')) for (const v of [0, 1]) assert.equal(pickCoverLand(seed, places({ [other]: v })), true);
  }
  const share = (heard) => Array.from({ length: 1000 }, (_, i) => pickCoverLand(i, heard?.(i) ?? null)).filter(Boolean).length / 1000;
  assert.ok(Math.abs(share(null) - COVER_LAND.share) < 0.05 && Math.abs(share((i) => places({ loud: (i + 0.5) / 1000 })) - COVER_LAND.share) < 0.05, 'as often as by the seed');
});

// ---- the page's own layers and feed hand the music over

const T = await load('vendor/three.webgpu.js');
const S = await load('vendor/three.tsl.js');
const { bareGpu } = await import('./fixtures/bare-gpu.mjs');
const { createLayers } = await load('layers.js');
const { SHAPES, STYLES, createLens } = await load('layers/lens.js');
const { FORM_SHAPES, createForm, startForm } = await load('layers/lens-forms.js');
const { createFeed } = await load('scene-wire.js');
const { createScore } = await load('proto/score.js');
const { songOf: madeUp } = await import('./fixtures/vj-songs.mjs');

ok('every_layer_asks_the_music_for_its_pick', () => {
  const layers = createLayers(bareGpu(T, S, 'webgpu'), { seed: 0 });
  const { ctx } = layers;
  const pick = (name) => layers.list.find((l) => l.name === name);
  const camera = () => ({ x: 0, y: 8, z: 0, lookX: 0, lookY: 5, lookZ: -40, fov: 58, roll: 0, aspect: 16 / 9, anchorY: 8, anchorZ: 0 });
  const frameOf = (seed, section, vj) => ({
    t: 0, dt: 1 / 30, cam: camera(), camera: ctx.camera, caps: ctx.caps, u: { light: 1, loud: 0.6, bass: 0.5, time: 0 }, events: [], section, cues: {}, looping: true, seed,
    live: { silent: false, scene: 1, features: { loud: 0.6 }, bands: null, song: null }, budget: { wfx: true, vjfx: true, water: 1, rings: 1 },
    director: { seed, beat: 0, bpm: 120, section, sections: 0, pending: null, fadeDir: 0, groove: { energy: 0.6 } }, vj: { part: 'build', tension: 0.4, ...vj },
  });
  /** What the memory is asked for, and with what: how well the first and the last of a row suit the music. */
  const visit = (seed, kind, heard, act, still = false) => {
    const asked = {};
    ctx.recall = (cat, ranked, key, ahead, fit) => { asked[cat] = fit ?? null; return ranked[0]; };
    ctx.score = Object.create(ctx.score, { heard: { value: heard, configurable: true } });
    // (a still's build names no kind)
    if (still) layers.build(seed); else layers.build(seed, kind);
    act?.();
    return asked;
  };
  const suits = (fit, row) => { assert.equal(typeof fit, 'function', `${row}: no music`); return fit(row.at(-1)) - fit(row[0]); };
  for (const v of [0, 1]) {
    const way = v ? 1 : -1;
    assert.equal(Math.sign(suits(visit(11 + v, 'underwater', places({ bright: v }))['look:sea'], SEA_BY_SOUND.row)), way, 'the sea');
    assert.equal(Math.sign(suits(visit(21 + v, 'grid', places({ dense: v }))['look:grid'], GRID_BY_DRUMS.row)), way, 'the grid');
    const asked = visit(31 + v, 'ground', places({ bright: v }), () => pick('sky').update(frameOf(31 + v, 'build', {})));
    assert.equal(Math.sign(suits(asked.trip, TRIPS_BY_SOUND)), way, 'the sun');
  }
  // the cover's landscape, over visits that are free for it
  ctx.coverPicture = { width: 256, height: 256 };
  const taken = [0, 1].map((loud) => {
    let n = 0;
    for (let seed = 100; seed < 130; seed++) { visit(seed, 'ground', places({ loud })); pick('coverland').update(frameOf(seed, 'build', {})); n += ctx.coverLand.picked; }
    return n;
  });
  assert.ok(taken[0] === 0 && taken[1] > 0, `the cover's landscape in ${taken} of 30 visits, quiet and loud`);
  // the centre piece, asked by its host alone
  const want = (seed, heard) => { visit(seed, 'ground', heard); pick('hero').update(frameOf(seed, 'build', {})); return pick('hero').centre.want; };
  assert.deepEqual([want(900001, places({ tune: 1 })), want(900002, places({ tune: 0, bass: 0, dense: 0 }))], ['ribbon', 'sphere']);
  // a still is the seed's picture on a page that has heard any song
  for (let seed = 200; seed < 230; seed++) {
    for (const v of [0, 1]) {
      const asked = visit(seed, 'ground', places({ bright: v, loud: v, tune: v, bass: v, dense: v }), () => { for (const name of ['sky', 'coverland', 'hero']) pick(name).update({ ...frameOf(seed, 'build', {}), looping: false }); }, true);
      assert.deepEqual(asked, {}, `seed ${seed}: a still asks the memory for nothing`);
      assert.equal(pick('hero').centre.want, pickCentre(seed, 0, 'ground'), `seed ${seed}`);
      assert.ok(!ctx.coverLand.picked || pickCoverLand(seed), `seed ${seed}: the cover's landscape`);
    }
  }
});

ok('the_lens_asks_the_music_once_a_passage', () => {
  const lens = createLens();
  const rhythm = {
    on: false, hush: false, kind: null, bars: 0, bar: -1, left: 0, lead: null, answer: null, power: 0, no: 0, nextNo: 1, nextLead: 'lens', nextAnswer: null, hash: 77, voices: [], pos: 0, level: 0, figure: null,
  };
  let asked = 0;
  const vj = { ...vjOf(places()), heard: () => { asked++; return places(); }, moment: {}, hit: {}, warp: {}, journey: {}, drift: {}, lens: {} };
  for (let i = 0; i < 30; i++) lens.step(1 / 30, { rhythm, vj });
  assert.equal(asked, 1);
  rhythm.nextLead = 'bands';
  lens.step(1 / 30, { rhythm, vj });
  assert.equal(asked, 1, 'another lead changes nothing');
  rhythm.nextNo = 2;
  for (let i = 0; i < 30; i++) lens.step(1 / 30, { rhythm, vj });
  assert.equal(asked, 2);
});

ok('no_passage_has_the_look_of_the_one_before_it', () => {
  for (let song = 1; song <= 40; song++) {
    const play = createLensPlay({ STYLES, SHAPES, FORM_SHAPES, startForm });
    const vj = vjOf(places({ dense: (song % 5) / 4, bright: (song % 3) / 2 }));
    const slot = () => ({ on: false, amt: 0, style: 0, shape: 0, r: 0, cx: 0, cy: 0, rot: 0, form: createForm() });
    let before = null;
    play.ready({ hash: song, no: -1, nextNo: 0, nextLead: 'lens', nextAnswer: null, on: false }, 1, 3, vj);
    for (let no = 0; no < 30; no++) {
      play.ready({ hash: song, no, nextNo: no + 1, nextLead: 'lens', nextAnswer: null, on: true }, 1, 3, vj);
      const st = slot();
      play.play(st, slot(), { n: 0, amp: 1, look: 0, entry: 0, out: false }, 1 / 60, 3);
      const now = [st.name, st.shapeName];
      assert.ok(now.every(Boolean));
      if (before) now.forEach((name, i) => assert.notEqual(name, before[i], `song ${song} passage ${no}`));
      before = now;
      play.stop();
    }
  }
});

ok('the_vj_hears_the_song_and_its_louder_side_through_the_feed', () => {
  const feed = createFeed({ force: null });
  const score = Object.create(createScore(), { heard: { value: places({ sure: 0, dense: 1 }) } });
  const { V } = feed.vj;
  assert.equal(V.heard(), null);
  assert.equal(V.leans(), 0);
  let t = 0;
  for (const step of madeUp('edm', { seed: 3, bars: 24 }).steps(30)) {
    t = step.t;
    if (t > 20) score.heard.sure = 1;
    const right = t > 38;
    const values = { ...step.values, l: right ? 0.4 : 0.6, r: 0.6 };
    const events = feed.director.step(step.dt, { frame: null, raw: step.values, values, now: t * 1000, offsetMs: 0, mute: false, pause: false });
    feed.vj.step(step.dt, { director: feed.director.state, values, events, level: 1, afford: { drift: 1, vjfx: true }, wallMs: t * 1000, score, jump() {} });
    if (t < 20) assert.equal(feed.vj.V.heard(), null);
    if (t > 21 && t < 38) assert.equal(feed.vj.V.leans(), 0);
  }
  assert.ok(t > 41);
  assert.equal(feed.vj.V.heard().dense, 1);
  assert.equal(feed.vj.V.leans(), 1, 'the left has gone quieter');
});
