/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for how the next scene is picked without holding the picture still (themes/voidgarden/scene-pick.js, layers/fold-plan.js, vj/conductor.js): a land is read
// no further than its answer needs, a search in small parts finds what a search in one go finds, and the live VJ spreads it over the steps of a bar: no step looks at more
// than a small share of the set, and the scenes, their moments and all the VJ says are those of a VJ that does all of it on the downbeat.
// Run: node voidgarden-pick.mjs [part of a case's name]. `VG_THEME` points it at another copy of the theme.
import assert from 'node:assert/strict';
import { heardOf, songOf } from './fixtures/vj-songs.mjs';
import { part, songOf as partsSong } from './fixtures/rhythm-songs.mjs';
import { cases, n } from './tally.mjs';

const VG = process.env.VG_THEME ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const load = (path) => import(`${VG}${path}`);
const { Features } = await load('features.js');
const { PICK, carriesOf, kindsOf, pickScene, searchScene } = await load('scene-pick.js');
const { landFolds, readFolds, foldDraw } = await load('layers/fold-plan.js');
const { createTerrain } = await load('layers/land.js');
const { pickLiquid } = await load('layers/liquid-kinds.js');
const { pickCity } = await load('layers/city-plan.js');
const { pickCoverLand } = await load('layers/cover-land-plan.js');
const { LIGHTS, lightsVisit } = await load('layers/cover-lights-plan.js');
const { createMood } = await load('layers/sky.js');
const { MOODS } = await load('layers/sky-kinds.js');
const { PLACES } = await load('proto/places.js');
const { kindWeights } = await load('worlds/index.js');
const { createDirector } = await load('director.js');
const { createMemory } = await load('vj/memory.js');
const { SEARCH, createVj } = await load('vj/conductor.js');

const { ok, okLater } = cases(process.argv[2]);
const NAMES = Object.keys(PLACES);

/** The whole land read, as far as a fold needs it: 28 rows of 11 heights; at most 2 % of them over 36, and three of four of those within 80 of the flight dry. */
function wholeLand(terrain) {
  let over = 0;
  let dry = 0;
  for (let z = -40; z > -1300; z -= 45) {
    const lane = (terrain.flightX ?? terrain.groundX ?? terrain.riverX)(z);
    for (let x = -100; x <= 100; x += 20) {
      const h = terrain.height(lane + x, z, 3);
      if (h > 36) over++;
      if (Math.abs(x) <= 80 && h > 0.25) dry++;
    }
  }
  return over <= 28 * 11 * 0.02 && dry >= 28 * 9 * 0.75;
}

ok('a_land_is_read_only_as_far_as_its_answer_needs', () => {
  let read = 0;
  let folds = 0;
  const LANDS = 260;
  for (let i = 0; i < LANDS; i++) {
    const terrain = createTerrain(i * 0.37 + 0.11);
    let heights = 0;
    const counted = { ...terrain, height: (...at) => { heights++; return terrain.height(...at); } };
    const want = wholeLand(terrain);
    assert.equal(landFolds(counted), want, `land ${i}`);
    assert.ok(heights <= 308);
    if (want) { assert.equal(heights, 308, 'one that folds is read whole'); folds++; } else read += heights;
    heights = 0;
    const rows = readFolds(counted);
    for (let row = rows.next(); !row.done; row = rows.next()) {
      assert.equal(row.value, heights, 'it says what it read');
      assert.ok(heights <= 11, `${heights} heights in one part`);
      heights = 0;
    }
  }
  assert.ok(folds > 20 && folds < LANDS - 20, `${folds} of ${LANDS} fold`);
  const each = read / (LANDS - folds);
  assert.ok(each < 308 * 0.6, `${each.toFixed(0)} heights of a land that does not`);
  console.log(`   ${folds} of ${LANDS} lands fold; of one that does not ${each.toFixed(0)} heights are read, of 308`);
});

ok('what_a_world_carries_is_the_first_of_its_list_that_it_has', () => {
  const tally = {};
  for (const kind of ['ground', 'mirror', 'sky']) {
    for (let i = 0; i < 700; i++) {
      const seed = Math.round((i * 7.31 + 0.02) * 100) / 100;
      const city = pickCity(seed, kind).on;
      const lights = lightsVisit(seed, kind);
      const ground = kind === 'ground';
      const want = pickLiquid(seed, kind).shown ? 'blobs'
        : ground && city && foldDraw(seed) && wholeLand(createTerrain(seed)) ? 'fold'
          : lights && (city || MOODS[createMood({ seed }).index].stars > LIGHTS.starsAbove) ? 'lights'
            : ground && !city && !lights && pickCoverLand(seed) ? 'cover' : city ? 'city' : 'plain';
      assert.equal(carriesOf({ kind, seed }), want, `${kind} ${seed}`);
      tally[want] = (tally[want] ?? 0) + 1;
    }
  }
  for (const word of Object.keys(PICK.carries.ground)) assert.ok(tally[word] > 5, `${word}: ${tally[word]}`);
});

ok('a_search_in_small_parts_finds_what_one_in_one_go_finds', () => {
  let most = 0;
  let longest = 0;
  const wholes = [];
  for (let walk = 0; walk < 6; walk++) {
    const d = createDirector();
    d.state.seed = 3.17 + walk * 11.3;
    const memory = createMemory({});
    const see = (at, i) => { for (const [cat, item] of Object.entries({ kind: at.kind, ...kindsOf(at.seed) })) memory.see(`world:${cat}`, item, i * 30000); };
    const shown = [d.state.worldAt(0)];
    see(shown[0], 0);
    let from = 0;
    for (let i = 1; i <= 40; i++) {
      const section = ['drop', 'groove', 'break', 'build'][i % 4];
      const ask = { worldAt: d.state.worldAt, from, shown: shown.slice(0, 4), memory, section, text: `${walk}:${i}`, places: walk % 3 ? NAMES : [], weigh: kindWeights(section, (i % 10) / 10) };
      const search = searchScene(ask);
      const took = [];
      let step = search.next();
      for (; !step.done; step = search.next()) took.push(step.value);
      const whole = took.reduce((sum, v) => sum + v, 0);
      assert.ok(Math.min(...took) > 0);
      most = Math.max(most, ...took);
      if (i % 4 === 1) assert.deepEqual([...searchScene(ask)], took, 'asked again, with every land known, it counts the same');
      assert.equal(step.value, pickScene(ask), `walk ${walk}, scene ${i}`);
      longest = Math.max(longest, whole);
      wholes.push(whole);
      from = step.value;
      shown.unshift(d.state.worldAt(from));
      see(shown[0], i);
    }
  }
  assert.ok(most <= 40, `a part of ${most}`);
  assert.ok(longest <= SEARCH.perBar, `a search of ${longest} does not fit a bar`);
  wholes.sort((a, b) => a - b);
  console.log(`   240 searches: ${wholes[120]} the median, ${longest} the longest, of the ${SEARCH.perBar} a bar has; the largest part ${most}`);
});

/** `song` through a director and a live VJ whose bar has `search` for the look ahead (none given: as on the page), `rate` steps a second: what was shown and said, and the most worlds of the set
 * a step looked at. `press` is called before each step. */
function show(song, { search, seed = 12.34, rate = 60, press = null }) {
  const memory = createMemory({});
  const director = createDirector({ memory });
  const vj = createVj({ memory, ...(search ? { search } : {}) });
  director.state.seed = seed;
  director.state.places = NAMES;
  let looks = 0;
  const { worldAt } = director.state;
  director.state.worldAt = (w) => { looks++; return worldAt(w); };
  const features = new Features();
  const out = { scenes: [], words: [], prepared: [], looks: 0, over: 0 };
  const dt = 1 / rate;
  let next = 0;
  for (let i = 1; i <= song.seconds * rate; i++) {
    const t = i * dt;
    let frame = null;
    while (next <= t) { frame = { ...song.frameAt(next), t: next * 1000 }; next += 1 / 30; }
    if (frame) features.observe(frame);
    features.step(dt, { gate: 1, mute: false });
    press?.(t, director);
    const events = director.step(dt, heardOf({ t, frame, raw: features.raw, values: features.values }));
    const before = looks;
    vj.step(dt, {
      director: director.state, values: features.values, events, level: 1, afford: { drift: 1, vjfx: true, wfx: true }, wallMs: t * 1000, cover: true, wayOut: true, outside: true, zoomReady: true,
      ink: { ready: true, busy: false, lost: false }, jump: (index, cover, kind) => director.jump(index, cover, events, kind),
    });
    out.looks = Math.max(out.looks, looks - before);
    if (looks - before > 400) out.over++;
    for (const e of events) {
      if (e.type === 'reseed') out.scenes.push(`${t.toFixed(3)} ${director.state.worldKind} ${e.seed}`);
      else if (e.type === 'vj-prepare') out.prepared.push({ t, beat: director.state.beat, world: `${e.kind} ${e.seed}` });
      else if (e.type.startsWith('vj-') && e.type !== 'vj-accent') out.words.push(`${t.toFixed(3)} ${e.type} ${e.kind ?? e.part ?? e.item ?? e.name ?? e.effect ?? ''}`);
    }
  }
  return out;
}

const FOUR = 'x...x...x...x...';
const BACK = '....x.......x...';
const OFFS = '..x...x...x...x.';
const ROLL = 'x.x.x.x.x.x.x.x.';
const drums = { kick: FOUR, snare: BACK, hat: OFFS };
const round = () => [
  part('verse', 12, 0.13, drums), part('break', 4, 0.05, { hat: OFFS, deep: 5 }), part('build', 8, 0.08, { to: 0.16, snare: ROLL, hat: ROLL }), part('drop', 24, 0.24, { ...drums, deep: 26 }),
];
const club = (bpm, rounds) => partsSong({ bpm, parts: Array.from({ length: rounds }, round).flat() }, 'club');
/** All of it on the downbeat; as good as none of it before a change or the next bar line asks. */
const AT_ONCE = Infinity;
const LAST_MOMENT = 1e-6;

await okLater('the_look_ahead_is_spread_over_steps_and_decides_what_it_would_at_once', async () => {
  let scenes = 0;
  for (const [bpm, rounds, seed, rate] of [[128, 4, 12.34, 60], [174, 5, 40.2, 30], [86, 2, 7.7, 60], [220, 7, 71.9, 20], [128, 2, 55.5, 144]]) {
    const song = club(bpm, rounds);
    const name = `${bpm} a minute, seed ${seed}, ${rate} steps a second`;
    const whole = show(song, { seed, rate, search: AT_ONCE });
    const page = show(song, { seed, rate });
    const late = show(song, { seed, rate, search: LAST_MOMENT });
    assert.ok(whole.looks > 600, `${name}: at once a step looks at ${whole.looks} worlds`);
    for (const [how, run] of [['spread', page], ['at the last moment', late]]) {
      assert.deepEqual(run.scenes, whole.scenes, `${name}, ${how}: the scenes`);
      assert.deepEqual(run.words, whole.words, `${name}, ${how}: what the VJ says`);
      assert.deepEqual(run.prepared.map((p) => p.world), whole.prepared.map((p) => p.world), `${name}, ${how}: the worlds made ahead`);
    }
    // a step's share of the longest search, by the steps the bar has, and the few looks beside the search
    const share = SEARCH.perBar / ((rate * 240) / bpm);
    assert.ok(page.looks <= share + 60, `${name}: a step looks at ${page.looks} worlds, its share is ${share.toFixed(0)}`);
    page.prepared.forEach((p, i) => assert.ok(Math.floor(p.beat / 4 + 1e-9) - Math.floor(whole.prepared[i].beat / 4 + 1e-9) <= 1, `${name}: world ${i} is asked for ${(p.beat - whole.prepared[i].beat).toFixed(2)} beats later`));
    scenes += whole.scenes.length;
  }
  assert.ok(scenes > 30, `${scenes} scenes`);
  console.log(`   ${scenes} scenes the same, worlds made ahead and all else the VJ says too`);
});

await okLater('a_scene_that_goes_takes_its_look_ahead_with_it', async () => {
  // another track, or a press for another scene, while a look ahead is under way: every bar line of some bars has one
  const song = club(174, 2);
  const barS = 240 / 174;
  for (const kind of ['track', 'scene', 'seed']) {
    const presses = [9, 24, 25, 47, 63, 80].map((bar) => bar * barS + 0.05);
    const press = () => { let k = 0; return (t, director) => { if (k < presses.length && t >= presses[k]) { k++; if (kind === 'track') director.track(`t${k}`, 'a'); else director.explore(kind); } }; };
    const [whole, page, late] = [AT_ONCE, undefined, LAST_MOMENT].map((search) => show(song, { search, seed: 31.4, rate: 30, press: press() }));
    for (const run of [page, late]) {
      assert.deepEqual(run.scenes, whole.scenes, `${kind}: the scenes`);
      assert.deepEqual(run.words, whole.words, `${kind}: what the VJ says`);
    }
    assert.ok(whole.scenes.length >= presses.length, `${kind}: ${whole.scenes.length} scenes`);
  }
});

console.log(`${n} ok`);
