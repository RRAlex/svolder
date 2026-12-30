/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The variety of Void Garden's scenes under `S` and `N` (themes/voidgarden/scene-pick.js): `N` another kind of
// scene each press, lands apart, every sky, the ground a quarter, with a memory that is empty, full or
// cannot be read; `S` the same place under another sky in other colours; and the same history picks the same scene. And of the scenes a song opens on, load after load of the
// page and turn after turn of the song: the same rules, and a scene's number brings it back.
// Run: node scripts/web-checks/node/voidgarden-variety.mjs
import assert from 'node:assert/strict';
import {
  keptStore, load, openRuns, pressRuns, sceneOf, tally, ticking,
} from '../../voidgarden-variety.mjs';
import { cases, n } from './tally.mjs';

const m = await load();
/** The drawn places: lands in the ground's place, and kinds of scene in another world's. */
const DRAWN = { lands: Object.values(m.PLACES).filter((host) => host === 'ground').length, kinds: Object.values(m.PLACES).filter((host) => host !== 'ground').length };
const { ok } = cases(process.argv[2]);

const holds = (runs, label) => {
  const t = tally(runs);
  assert.equal(t.again.kind, 0, `${label}: the same kind of scene twice in a row`);
  assert.equal(t.again.sky, 0, `${label}: the same sky twice in a row`);
  assert.equal(t.again.colours, 0, `${label}: the same colour program twice in a row`);
  assert.equal(t.again.landWithin4, 0, `${label}: a land back within 4 scenes`);
  assert.equal(Object.keys(t.shares.sky).length, m.MOODS.length, `${label}: every sky is met`);
  const ground = Object.entries(t.shares.kind).filter(([kind]) => (m.PLACES[kind] ?? kind) === 'ground').reduce((sum, [, share]) => sum + share, 0);
  // (a quarter, less the first `N` of each song, which starts on the ground: one arrival in six where half the presses are `S`)
  assert.ok(ground > 0.17 && ground < 0.3, `${label}: the ground's share, its drawn lands with it, is ${ground}`);
  assert.ok(t.shares.kind.ground > ground * 0.4 && t.shares.kind.ground < ground * 0.6, `${label}: about half of it is the plain ground (${t.shares.kind.ground})`);
  assert.equal(Object.keys(t.shares.kind).length, 8 + Object.keys(m.PLACES).length, `${label}: every kind of scene is met, every drawn place too`);
  return t;
};

ok('3000_tracks_of_12_presses_keep_the_rules_through_one_memory', () => {
  const t = holds(pressRuns(m, { tracks: 3000, presses: 12 }), 'a memory that fills');
  // (kelp is the sea's alone: no seed's first land grows it)
  for (const [cat, count] of [['land', 18 + DRAWN.lands], ['flora', 13], ['water', 8], ['colours', 11]]) {
    assert.equal(Object.keys(t.shares[cat]).length, count, `every ${cat} is met`);
  }
});

ok('a_full_memory_and_one_that_cannot_be_read_keep_them_too', () => {
  holds(pressRuns(m, { tracks: 250, memory: ticking(m, { fill: true }) }), 'a full memory');
  const refuse = () => {
    throw new Error('refused');
  };
  const store = { getItem: refuse, setItem: refuse };
  holds(pressRuns(m, { tracks: 250, memory: ticking(m, { store }) }), 'an unreadable memory');
  holds(pressRuns(m, { tracks: 250, keys: 'N', memory: m.createMemory() }), 'a clock that never moves');
});

ok('S_keeps_the_place_and_changes_its_sky_and_colours_whatever_was_pressed_before', () => {
  let stays = 0;
  for (const run of pressRuns(m, { tracks: 500 })) {
    for (let i = 1; i < run.length; i++) {
      if (!run[i].stay) continue;
      stays++;
      assert.ok(m.samePlace(run[i - 1], run[i]), `${run[i - 1].kind}, ${run[i - 1].land} stays (${run[i].kind}, ${run[i].land})`);
      assert.notEqual(run[i].sky, run[i - 1].sky);
      assert.notEqual(run[i].colours, run[i - 1].colours);
    }
  }
  assert.ok(stays > 2000, `${stays} presses of S`);
});

ok('N_goes_to_any_other_kind_of_scene', () => {
  const firsts = pressRuns(m, { tracks: 250, presses: 1, keys: 'N' }).map((run) => run[1].kind);
  assert.equal(new Set(firsts).size, 7 + DRAWN.kinds, 'every kind but the track’s own ground follows it');
});

ok('the_same_history_and_memory_pick_the_same_scenes', () => {
  assert.deepEqual(pressRuns(m, { tracks: 8 }), pressRuns(m, { tracks: 8 }));
});

const refusing = () => {
  const refuse = () => {
    throw new Error('refused');
  };
  return { getItem: refuse, setItem: refuse };
};

ok('page_loads_during_one_song_open_on_every_scene_land_and_sky_and_none_comes_right_back', () => {
  for (const kinds of [['ground'], null]) {
    const runs = openRuns(m, kinds ? { loads: 200, kinds, places: [] } : { loads: 400 });
    const t = tally(runs);
    const label = kinds ? 'the ground alone' : 'every scene';
    assert.equal(t.again.landWithin4, 0, `${label}: a land twice within four loads`);
    assert.equal(t.again.sky, 0, `${label}: the same sky at two loads in a row`);
    assert.equal(t.again.colours, 0, `${label}: the same colour program at two loads in a row`);
    if (kinds) assert.equal(Object.keys(t.shares.land).length, m.LANDS.length, `${label}: every land is met`);
    assert.equal(Object.keys(t.shares.sky).length, m.MOODS.length, `${label}: every sky is met`);
    assert.equal(Object.keys(t.shares.kind).length, kinds ? 1 : 8 + Object.keys(m.PLACES).length, `${label}: every kind open to it is met`);
    const near = (list, apart) => list.findIndex((x, i) => x !== null && list.slice(Math.max(0, i - apart), i).includes(x));
    if (!kinds) {
      const hosts = runs[0].map((s) => m.hostOfWorld(s.kind));
      assert.equal(near(hosts, 1), -1, `${label}: two in a row that stand in for the same world`);
      const ground = hosts.filter((h) => h === 'ground').length / hosts.length;
      assert.ok(ground > 0.18 && ground < 0.36, `${label}: the ground's share, its drawn lands with it, is ${ground}`);
      assert.equal(near(runs[0].map((s) => (m.PLACES[s.kind] ? s.kind : null)), 4), -1, `${label}: a drawn place within four loads`);
    }
    assert.equal(near(runs[0].map((s) => s.look), 3), -1, `${label}: a colouring of the song within three loads`);
    const weathers = runs[0].map((s) => s.weather);
    assert.equal(new Set(weathers).size, 8, `${label}: every weather is met, and none`);
    for (const [i, w] of weathers.entries()) assert.ok(!w || !weathers.slice(Math.max(0, i - 3), i).includes(w), `${label}: ${w} again at load ${i}`);
    assert.ok(new Set(runs[0].map((s) => s.seed)).size > runs[0].length * 0.9, `${label}: the scenes are not a few that come back`);
  }
});

ok('a_scenes_number_brings_it_back_whatever_the_page_remembers', () => {
  for (const s of openRuns(m, { loads: 12 })[0]) {
    for (const store of [null, keptStore(), refusing()]) {
      const [again] = openRuns(m, { loads: 2, store, visit: { at: s.at, set: 0 }, start: 5e11 });
      assert.deepEqual(again, [s, s]);
    }
  }
});

ok('a_page_that_cannot_keep_its_memory_and_one_with_a_full_memory_still_open_on_other_scenes', () => {
  for (const store of [null, refusing(), { getItem: () => '{"v":1,"cats":', setItem() {} }]) {
    const t = tally(openRuns(m, { loads: 400, store }));
    assert.equal(Object.keys(t.shares.kind).length, 8 + Object.keys(m.PLACES).length, 'every kind of scene is met');
    assert.equal(Object.keys(t.shares.sky).length, m.MOODS.length, 'every sky is met');
    assert.ok(t.again.landWithin4 < 0.25, `a land within four loads: ${t.again.landWithin4}`);
  }
  const store = keptStore();
  const full = ticking(m, { store, fill: true });
  full.save();
  const start = 60 * 60 * 1000;
  const t = tally(openRuns(m, { loads: 50, store, start }));
  assert.deepEqual([t.again.landWithin4, t.again.sky, t.again.kind], [0, 0, 0]);
});

ok('the_same_song_twice_in_one_visit_opens_on_two_scenes_and_a_page_told_so_on_its_own', () => {
  const plays = (visit) => {
    const memory = ticking(m);
    const feed = m.createFeed({ memory, visit, draw: 7 });
    const run = [];
    let at = 0;
    for (const title of ['A', 'B', 'A', 'B', 'A', 'A2']) {
      for (let i = 0; i < 90; i++) {
        at += 1 / 30;
        feed.step(1 / 30, at * 1000, { page: { host: { track: { headline: title, artist: 'x' } } }, wallMs: 1e12 + at * 1000 });
      }
      const d = feed.director.state;
      assert.equal(d.trackFade, false, 'the fade has taken the scene');
      run.push({ ...sceneOf(m, d.seed, d.worldKind), song: title });
    }
    return run;
  };
  const run = plays(null);
  const t = tally([run]);
  assert.deepEqual([t.again.landWithin4, t.again.sky, t.again.kind], [0, 0, 0]);
  assert.equal(new Set(run.map((s) => s.seed)).size, run.length);
  assert.equal(plays(m.HOME)[0].seed, m.seedOf('A', 'x'), 'the first world of the song');
  assert.equal(plays(m.HOME)[0].kind, 'ground');
});

console.log(`${n} ok`);
