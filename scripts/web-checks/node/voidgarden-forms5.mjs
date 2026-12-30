/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The forms of the cave of light and of the stair falls (themes/voidgarden/proto/kind-cave.js, cave-forms.js, stairs*.js) in plain node: which
// one a visit gets, by its seed and by the music, over made-up songs too; the proportions and what in the music brings each; one form coming
// from afar to the flight and back as it came; nothing in the camera's way in any form and at any stage of the change; a stroke that runs down
// the well and the broken flights basin by basin; and what is drawn of a form that is not there: nothing.
//   node voidgarden-forms5.mjs [word ...]      (the cases whose names hold one of the words; all with none, about three minutes)
import assert from 'node:assert/strict';
import { cases, n } from './tally.mjs';

// (the page's modules read the address once: a place drawn as in the page has a process of its own)
const drawn = process.env.FORMS_DRAWN ?? null;
if (drawn) globalThis.location = { search: drawn === 'cave' ? '?vg-debug=world:cave' : `?vg-debug=land:${drawn}` };
const { part, songOf } = await import('./fixtures/rhythm-songs.mjs');
const { apart, beginsEvenly, bringsItsOwn, followsTheMusic, heardIn, music, nothing, pairs, seedFor, seedsOf: seeds, visitOf } = await import('./fixtures/forms-of.mjs');
const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const { pairOf } = await import(`${VG}proto/forms.js`);
const { moodFor } = await import(`${VG}proto/mood.js`);
const { mulberry } = await import(`${VG}rng.js`);
const cave = await import(`${VG}proto/cave-forms.js`);
const stairs = await import(`${VG}proto/stairs-forms.js`);
const PLACES = { cave, stairs };

const { okLater: ok } = cases(process.argv.slice(2));
const placeOf = (name) => ({ name, forms: PLACES[name].FORMS });

await ok('with_nothing_heard_every_form_comes_about_as_often', () => { for (const name of Object.keys(PLACES)) beginsEvenly(placeOf(name), 0.33); });
await ok('the_music_a_form_is_for_brings_it', () => { for (const name of Object.keys(PLACES)) bringsItsOwn(placeOf(name)); });

const [LOW, HIGH] = [[[9, 0, 4], [5, 9, 0], [2, 5, 9], [4, 7, 11]], [[2, 6, 9], [7, 11, 2], [9, 1, 4], [2, 6, 9]]];
/** Songs that nothing here was fitted to. */
const fresh = () => ({
  dub: songOf({ bpm: 140, parts: [part('a', 16, 0.08, { kick: 'x.........x.....', snare: '........x.......', chords: LOW, deep: 18 }), part('b', 32, 0.2, { kick: 'x.....x...x.....', snare: '........x.......', hat: '..x...x...x...x.', chords: LOW, deep: 20 })] }, 'dub'),
  lofi: songOf({ bpm: 84, parts: [part('a', 48, 0.1, { kick: 'x.....x...x.....', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.', chords: HIGH, deep: 9 })] }, 'lofi'),
  march: songOf({ bpm: 112, parts: [part('a', 24, 0.09, { kick: 'x.......x.......', snare: 'x..xx..xx..xx..x', chords: HIGH, deep: 12 }), part('b', 24, 0.17, { kick: 'x...x...x...x...', snare: 'x..xx..xx..xx..x', chords: HIGH, deep: 12 })] }, 'march'),
  trance: songOf({ bpm: 136, parts: [part('a', 16, 0.06, { hat: '..x...x...x...x.', kick: 'x...x...x...x...', chords: LOW, deep: 5 }), part('b', 32, 0.21, { kick: 'x...x...x...x...', snare: '....x.......x...', hat: 'xxxxxxxxxxxxxxxx', chords: LOW, deep: 11 })] }, 'trance'),
});
/** The same song with its high end up: the song maker holds that at one level, so none of its songs is a bright one. */
const lit = (song, by = 90) => ({
  ...song,
  frameAt: (t) => { const f = song.frameAt(t); const up = (side) => side.map((v, i) => (i > side.length * 0.55 ? Math.min(255, v + by) : v)); return { ...f, left: up(f.left), right: up(f.right) }; },
});

await ok('over_songs_it_was_not_fitted_to_every_form_is_shown_and_a_bright_one_begins_in_the_ice', () => {
  const heard = Object.entries(fresh()).map(([word, song]) => [word, heardIn(song, 7)]);
  for (const [name, { FORMS }] of Object.entries(PLACES)) {
    const words = Object.keys(FORMS);
    const first = Object.fromEntries(words.map((w) => [w, 0]));
    const shown = { ...first };
    for (const [word, rows] of heard) {
      assert.ok(rows.length >= 3, `${word} is known for ${rows.length} times eight bars`);
      // (every song counts alike, however long it is known)
      for (const mood of rows) for (const seed of seeds(24)) {
        const { names } = pairOf(placeOf(name), seed, moodFor({}, mood, seed), null);
        first[names[0]] += 1 / (24 * rows.length * heard.length);
        for (const w of names) shown[w] += 1 / (24 * rows.length * heard.length);
      }
    }
    const list = (of) => words.map((w) => `${w} ${(of[w] * 100).toFixed(0)}`).join(', ');
    console.log(`     ${name}: begins, % of the visits: ${list(first)}; is there at all: ${list(shown)}`);
    for (const w of words) assert.ok(shown[w] > 0.15, `${name}: ${w} is in ${(shown[w] * 100).toFixed(0)} % of the visits`);
    assert.ok(words.filter((w) => first[w] > 0.1).length >= 3, `${name} begins in one form or two alone: ${list(first)}`);
  }
  const bright = heardIn(lit(songOf({ bpm: 96, parts: [part('a', 32, 0.09, { kick: 'x.......x.......', hat: '..x...x...x...x.', deep: 8 })] }, 'glass')), 7);
  const got = bright.flatMap((mood) => seeds(24).map((seed) => pairOf(placeOf('cave'), seed, moodFor({}, mood, seed), null).names[0]));
  assert.ok(got.filter((w) => w === 'ice').length > 0.8 * got.length, `a bright song: the ice begins ${got.filter((w) => w === 'ice').length} of ${got.length} visits (bright ${bright.map((m) => m.bright.toFixed(2))})`);
});

await ok('the_proportions_follow_the_music_and_the_seed_bends_them_a_little', () => {
  const made = {
    cave: (seed, mood) => cave.sizesOf(mood, mulberry(seed)),
    stairs: (seed, mood) => stairs.planOf(mulberry(seed), ['terraces', 'well'], mood),
  };
  for (const [name, { PROPORTIONS }] of Object.entries(PLACES)) {
    assert.ok(new Set(Object.values(PROPORTIONS).map((row) => row[2])).size >= 4, `${name}: four measures of the music at the least`);
    // (a whole number is as near as the next one)
    followsTheMusic(name, PROPORTIONS, made[name], (key) => (key === 'turn' ? 1 : 0));
  }
});

await ok('stairs_the_second_form_comes_from_afar_and_goes_back_as_it_came', async () => {
  const { land } = await import(`${VG}proto/stairs.js`);
  for (const pair of pairs(Object.keys(stairs.FORMS))) {
    const { P, s } = visitOf(land, 31.7, pair);
    s.ref = 0;
    const depths = Array.from({ length: 36 }, (_, i) => 20 - i * 10);
    const read = (form) => { s.form = form; return depths.map((z) => stairs.shareAt(P, pair[1], z, s)); };
    const way = Array.from({ length: 21 }, (_, i) => read(i / 20));
    assert.ok(way[0].every((v) => v === 0) && way[20].every((v) => v === 1), `${pair.join(' to ')}: none of it before, all of it after`);
    for (const row of way) for (let i = 1; i < row.length; i++) assert.ok(row[i] >= row[i - 1] - 1e-9, `${pair.join(' to ')}: there is no less of it farther ahead`);
    for (let k = 1; k < way.length; k++) for (let i = 0; i < depths.length; i++) assert.ok(way[k][i] >= way[k - 1][i] - 1e-9, `${pair.join(' to ')}: it only comes`);
    assert.ok(way[10][2] === 0 && way[10].at(-1) > 0.99, `${pair.join(' to ')}: half way it stands ahead and not here`);
    for (let k = 20; k >= 0; k -= 4) assert.deepEqual(read(k / 20), way[k], 'back it is as it was');
    // the two of a place are all of it, at every place
    for (const z of depths) { s.form = 0.5; assert.ok(Math.abs(stairs.shareAt(P, pair[0], z, s) + stairs.shareAt(P, pair[1], z, s) - 1) < 1e-9); }
  }
});

await ok('stairs_nothing_stands_or_hangs_in_the_way_in_any_form_and_change', async () => {
  const { land } = await import(`${VG}proto/stairs.js`);
  let least = Infinity;
  for (const pair of pairs(Object.keys(stairs.FORMS))) {
    for (const seed of seeds(6)) {
      const { P, s } = visitOf(land, seed + pair[0].length * 3, pair, music({ bass: 1, dense: 1, bright: seed % 1 }, seed));
      const roof = land.roof(P);
      assert.equal(roof === null, !pair.includes('well'), 'the well alone has a roof');
      for (const form of [0, 0.35, 0.6, 1]) {
        for (let k = 0; k < 60; k++) {
          const z = -40 - (k * 37.7 + seed) * 1.3;
          Object.assign(s, { form, z: z + 12, ref: z + 12, x: P.line(z + 12) });
          for (const d of [-2.5, 0, 2.5]) {
            const x = P.line(z) + d;
            const h = land.height(P, s, x, z);
            assert.ok(Number.isFinite(h) && land.level(P, s) === land.level(P, s) && h < 26, `${pair.join(' to ')} at ${form}: the ground at ${h}`);
            // over the ground, or over the sea far under the broken flights, there is room for the flight
            const from = Math.max(h, 0) + 3;
            let room = 0;
            while (room < 12 && !land.blocked(P, s, x, from + room, z)) room++;
            least = Math.min(least, room);
            assert.ok(room >= 9, `${pair.join(' to ')} at ${form}, seed ${seed.toFixed(1)}: ${room} free over the flight at ${d} across`);
          }
        }
      }
    }
  }
  console.log(`     at least ${least} units free over the flight`);
});

await ok('stairs_the_pieces_are_of_many_builds_and_none_comes_into_the_lane', () => {
  const P = stairs.planOf(mulberry(5), ['broken', 'broken'], music({ bass: 1, dense: 1 }));
  P.line = () => 0;
  const s = { z: 0, form: 0 };
  const shapes = new Set();
  const basins = new Set();
  let winding = 0;
  let count = 0;
  for (let id = 0; id < 600; id++) {
    const p = stairs.pieceAt(P, id);
    if (p.basins === 0) continue;
    count++;
    shapes.add(`${p.up} ${p.back} ${p.wide}`);
    basins.add(p.basins);
    if (Math.abs(p.curl) > 0.1) winding++;
    for (let j = 0; j < p.basins; j++) {
      // the corners of a basin, as it is drawn
      const [bx, , , wx, wz] = stairs.basinAt(p, j);
      const [a, b] = [stairs.STEP.wide * p.size * p.wide * (1 + p.taper * j) * 1.12, stairs.STEP.deep * p.size];
      for (const [e, f] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
        const x = p.x + bx + wx * b * e - wz * a * f;
        assert.ok(Math.abs(x) > 2.5 + 3 && Math.sign(x) === p.side, `the piece ${id}, basin ${j}: a corner ${x.toFixed(1)} from the flight`);
        assert.ok(Number.isFinite(wx + wz));
      }
    }
  }
  assert.ok(shapes.size === 4 && basins.size >= 5 && winding > 0.3 * count, `${shapes.size} builds, ${[...basins].sort()} basins, ${winding} of ${count} wind`);
  for (let z = 0; z > -4000; z -= 2) for (const x of [-2.5, 0, 2.5]) for (const y of [0, 6, 12, 18]) assert.ok(!stairs.inPieces(P, s, x, y, z), `a piece in the lane at ${z}`);
});

await ok('cave_the_ice_has_two_hues_far_apart_and_the_lamps_a_warm_one_in_every_set', async () => {
  const { CAVE, caveTones, createCaveIce } = await import(`${VG}proto/shades.js`);
  const { hueGap, oklchLinear, oklchOf, palette } = await import(`${VG}palette.js`);
  const T = await import(`${VG}vendor/three.core.js`);
  const rgb = (L, C, h) => { const [r, g, b] = oklchLinear(L, C, h, [0, 0, 0]).map((v) => Math.max(v, 0)); return { r, g, b }; };
  const sound = (list, what) => {
    const [one, two, lamp, snow] = caveTones(list);
    for (const h of [one, two]) assert.ok(h >= 165 && h <= 332, `${what}: ice of the hue ${h}`);
    assert.ok(hueGap(one, two) >= 64, `${what}: the two ices are ${one} and ${two}`);
    assert.ok(lamp >= CAVE.warm[0] && lamp <= CAVE.warm[1], `${what}: a lamp of the hue ${lamp}`);
    assert.ok(snow >= CAVE.snow[0] && snow <= CAVE.snow[1], `${what}: snow of the hue ${snow}`);
    return [one, two];
  };
  const wheel = Array.from({ length: 24 }, (_, i) => i * 15);
  for (const a of wheel) for (const b of wheel) for (const c of wheel) sound([rgb(0.8, 0.1, a), rgb(0.6, 0.12, b), rgb(0.7, 0.15, c)], `${a} ${b} ${c}`);
  sound([rgb(0.9, 0, 0), rgb(0.5, 0, 0), rgb(0.7, 0, 0)], 'greys');
  // over songs: many families of colour, green among them, magenta seldom
  const families = {};
  const name = (h) => (h < 192 ? 'green' : h < 226 ? 'cyan' : h < 252 ? 'azure' : h < 284 ? 'blue' : h < 306 ? 'violet' : 'magenta');
  const songs = 300;
  for (let i = 0; i < songs; i++) {
    const hexes = palette(null, { title: `song ${i}`, artist: '' }, i % 6, () => ({ loud: 0.6, land: 'ground' }));
    const pair = sound(hexes.slice(0, 3).map((hex) => rgb(...oklchOf(hex))), `song ${i}`).map(name).sort().join(' ');
    families[pair] = (families[pair] ?? 0) + 1;
  }
  const share = (hue) => Object.entries(families).reduce((sum, [pair, k]) => sum + (pair.includes(hue) ? k : 0), 0) / songs;
  assert.ok(Object.keys(families).length >= 8 && Math.max(...Object.values(families)) < songs / 3, JSON.stringify(families));
  const pink = Object.entries(families).reduce((sum, [pair, k]) => sum + (/violet|magenta/.test(pair) ? k : 0), 0) / songs;
  assert.ok(share('green') > 0.35 && share('magenta') < 0.3 && pink < 0.6, `green in ${share('green')}, magenta in ${share('magenta')}, one of violet and magenta in ${pink}`);
  // another set goes over within a second, a visit begins with its own
  let list = [rgb(0.8, 0.1, 150), rgb(0.6, 0.12, 260), rgb(0.7, 0.15, 60)];
  const ice = createCaveIce({ T, S: { uniform: (value) => ({ value }) } }, () => list);
  const at = () => ice.nodes[0].value.clone();
  ice.step(0);
  const from = at();
  list = [rgb(0.8, 0.1, 300), rgb(0.6, 0.12, 200), rgb(0.7, 0.15, 60)];
  ice.step(1 / 60);
  assert.ok(at().distanceTo(from) < 0.1, 'not at once');
  for (let i = 2; i < 120; i++) ice.step(i / 60);
  const over = at();
  ice.rest();
  ice.step(5);
  assert.ok(from.distanceTo(at()) > 0.3 && over.distanceTo(at()) < 0.01, 'all of the way over');
  console.log(`     green in ${Math.round(share('green') * 100)} % of the songs, magenta in ${Math.round(share('magenta') * 100)} %, violet or magenta in ${Math.round(pink * 100)} %, ${Object.keys(families).length} pairs`);
});

await ok('cave_a_hall_has_light_ahead_from_both_sides_and_no_opening_starts_or_stops_in_sight', () => {
  const { HALL, hallHoles } = cave;
  const rnd = (id, k) => { const x = Math.sin(id * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
  const sides = [0, 0];
  let was = null;
  for (let z = 0; z > -HALL.step * 6; z -= 0.5) {
    const holes = hallHoles(rnd, z, 19);
    assert.equal(holes.length, 3);
    const now = new Map(holes.map(([at, x, width, k]) => [`${at} ${width}`, { ahead: z - at, x, k }]));
    // one that was not there a step ago, or is there no more, gave no light
    for (const [key, h] of now) if (was && !was.has(key)) assert.ok(h.k < 0.01, `${key} starts at ${h.k}, ${h.ahead} ahead`);
    for (const [key, h] of was ?? []) if (!now.has(key)) assert.ok(h.k < 0.01, `${key} stops at ${h.k}, ${h.ahead} ahead`);
    for (const [key, h] of now) if (was?.has(key)) assert.ok(Math.abs(h.k - was.get(key).k) < 0.05, 'a jump');
    // and somewhere before the eye one stands open
    assert.ok([...now.values()].some((h) => h.k > 0.9 && h.ahead > 0 && h.ahead < 175), `no light ahead at ${z}`);
    for (const h of now.values()) sides[+(h.x > 0)]++;
    was = now;
  }
  assert.ok(Math.min(...sides) > Math.max(...sides) * 0.4, `the light comes from ${sides}`);
});
await ok('cave_no_giant_crosses_the_flight', () => {
  const { GIANT, giantOf, inGiant, sizesOf } = cave;
  const rnd = (id, k) => { const v = Math.sin(id * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); };
  let nearest = Infinity;
  for (const bass of [0, 0.5, 1]) {
    const size = sizesOf(music({ bass, dense: 1 }));
    for (let id = 0; id < 400; id++) {
      const g = giantOf(rnd, id, size);
      nearest = Math.min(nearest, Math.abs(g.d) - g.r);
      assert.ok(g.l > 5 && g.m === GIANT.root && Number.isFinite(g.a + g.tz), 'it has a point on the one side and its foot on the other');
      // a place in its middle, where it is nearest, lies in it; the way of the flight does not
      const [c, s] = [Math.cos(g.a), Math.sin(g.a)];
      assert.ok(inGiant(rnd, size, -s * g.d, c * g.d, id * GIANT.step), `the crystal ${id} is where it is drawn`);
    }
    for (let z = 0; z > -3000; z -= 3) for (const [x, y] of [[0, 0], [4, 0], [-4, 0], [0, 4], [0, -4]]) assert.ok(!inGiant(rnd, size, x, y, z, 1), `a crystal by the flight at ${z}`);
  }
  assert.ok(nearest >= GIANT.clear - 1e-9, `the nearest passes ${nearest.toFixed(1)} from the middle`);
});

/** The corners of what a mesh draws and what else its vertices say: `at(i)` a corner's place, `of(name, i)` a varying's numbers. */
function cornersOf(gl, mesh, ctx) {
  const V = gl.vertices(mesh, ctx.camera, ctx.scene);
  const find = (end) => { const v = V.prog.vs.outs.find((o) => end.test(o.name)); assert.ok(v, `${mesh.material.name} says ${end}`); return v; };
  const read = (v, k, i) => Array.from({ length: k }, (_, c) => V.out[i * V.stride + 4 + v.at + c]);
  const place = find(/At$/);
  return { count: V.n * V.inst, per: V.n, at: (i) => read(place, 3, i), of: (end, k, i) => read(find(end), k, i) };
}

await ok('stairs_what_is_drawn_leaves_the_way_free_and_a_form_that_is_not_there_is_not_drawn', async () => {
  if (!drawn) { apart(import.meta.url, 'stairs', 'stairs_what_is_drawn'); return; }
  if (drawn !== 'stairs') return;
  const { sceneOf } = await import('./fixtures/land-scene.mjs');
  const { createSoftGl } = await import('./fixtures/soft-gl.mjs');
  const scene = await sceneOf('stairs', 1);
  const { T, S, ctx } = scene;
  let form = 0;
  Object.defineProperty(ctx.score, 'form', { get: () => form, set() {}, configurable: true });
  const own = { well: /well/, broken: /broken|water|Mist/i };
  for (const [a, b, at] of [['well', 'broken', 0], ['broken', 'well', 0], ['steps', 'broken', 0.5], ['terraces', 'well', 0.5], ['well', 'broken', 0.6], ['terraces', 'steps', 0.5]]) {
    form = at;
    scene.force = { shot: 'plain' };
    ctx.score.heard.sure = 0; // (the track of the looks before would choose)
    scene.build(seedFor(placeOf('stairs'), [a, b]));
    const { P, s, made } = scene.worlds.module.probe();
    assert.deepEqual(P.forms, [a, b]);
    scene.fly(2.5);
    const here = `${a} to ${b} at ${at}`;
    const { x, y, z } = ctx.camera.position;
    const on = (o) => o.geometry.drawRange.count > 0;
    for (const o of made.objects) assert.ok(o.visible && (o.geometry.drawRange.count === 0 || o.geometry.drawRange.count === Infinity), 'nothing changes what the renderer built for it');
    // (the renderer made its program ahead, and it costs nothing until it comes)
    if (at === 0) for (const [name, words] of Object.entries(own)) for (const o of made.objects.filter((m) => words.test(m.material.name) && !/^land-(stairs|pools)$/.test(m.material.name))) assert.equal(on(o), a === name, `${here}: ${o.material.name}`);
    ctx.scene.updateMatrixWorld(true);
    const gl = createSoftGl({ T, S, width: 64, height: 36 });
    let nearest = Infinity;
    let count = 0;
    for (const mesh of made.objects) {
      if (!on(mesh) || (mesh.material.transparent && !/pools|water/.test(mesh.material.name))) continue;
      const V = cornersOf(gl, mesh, ctx);
      for (let i = 0; i < V.count; i++) {
        const q = V.at(i);
        assert.ok(q.every(Number.isFinite), `${here}: every corner of ${mesh.material.name} has a place`);
        count++;
        nearest = Math.min(nearest, Math.hypot(q[0] - x, q[1] - y, q[2] - z));
        const ahead = s.z - q[2];
        const beside = q[0] - P.line(q[2]);
        if (ahead < 0 || ahead > 100 || Math.abs(beside) > 2.5 || /pools|water/.test(mesh.material.name)) continue;
        const over = q[1] - Math.max(0, scene.worlds.module.probe().land.height(P, s, q[0], q[2]));
        assert.ok(over < 2.4 || over > 20, `${here}: ${mesh.material.name} in the lane, ${ahead.toFixed(0)} ahead and ${over.toFixed(1)} over the ground`);
      }
    }
    assert.ok(nearest > 0.9, `${here}: ${nearest.toFixed(2)} from the camera`);
    for (const k of ['pow', 'sqrt', 'log', 'nan']) assert.equal(gl.bad[k], 0, `${here}: ${k} of a number it is not defined for`);
    console.log(`     ${here}: nearest ${nearest.toFixed(1)}, ${Math.round(count / 1000)}k corners`);
  }
});

await ok('stairs_a_stroke_runs_down_the_basins', async () => {
  if (!drawn) { apart(import.meta.url, 'stairs', 'stairs_a_stroke_runs'); return; }
  if (drawn !== 'stairs') return;
  const { sceneOf } = await import('./fixtures/land-scene.mjs');
  const { createSoftGl } = await import('./fixtures/soft-gl.mjs');
  const scene = await sceneOf('stairs', 1);
  const { T, S, ctx } = scene;
  let form = 0;
  Object.defineProperty(ctx.score, 'form', { get: () => form, set() {}, configurable: true });
  const { LONG, RUN } = stairs;
  for (const [name, second] of [['well', 'steps'], ['broken', 'steps']]) {
    form = 0;
    scene.force = { shot: 'plain' };
    ctx.score.heard.sure = 0;
    scene.build(seedFor(placeOf('stairs'), [name, second]));
    scene.fly(1);
    const { made, s } = scene.worlds.module.probe();
    const mesh = made.objects.find((o) => new RegExp(`stair-${name}$`).test(o.material.name));
    // every pool of the table has the same stroke, so old
    const { step } = made.stairs;
    let age = 0;
    made.stairs.step = (...x) => { step(...x); const t = made.stairs.table; for (let i = t.length / 2; i < t.length; i += 4) t.set([0, age * 17, 1, 0], i); return made.stairs; };
    ctx.scene.updateMatrixWorld(true);
    /** The light of every basin, by how far down the stair it lies: in seconds of the stroke's way. */
    const lights = (t) => {
      age = t;
      scene.fly(1 / 30);
      const V = cornersOf(createSoftGl({ T, S, width: 64, height: 36 }), mesh, ctx);
      const out = [];
      for (let i = 0; i < V.count / V.per; i++) {
        const [x, y, z] = V.at(i * V.per);
        if (y < -500 || z > s.z || z < s.z - 200) continue;
        out.push([((z / LONG) % 1 + 1) % 1, V.of(/Lamp$/, 4, i * V.per)[0], x]);
      }
      return out;
    };
    if (name === 'well') {
      const first = (rows, from, to) => { const list = rows.filter(([k]) => k >= from && k < to).map((r) => r[1]); assert.ok(list.length > 2); return list.reduce((a, b) => a + b) / list.length; };
      const [early, late] = [lights(0.08), lights(RUN.well * 0.95)];
      assert.ok(first(early, 0, 0.1) > 0.8 && first(early, 0.5, 0.95) < 0.05, `at first the top basins alone are lit: ${first(early, 0, 0.1).toFixed(2)} and ${first(early, 0.5, 0.95).toFixed(2)}`);
      assert.ok(first(late, 0.7, 0.9) > 2 * first(late, 0, 0.15), `then those farther down: ${first(late, 0.7, 0.9).toFixed(2)} and ${first(late, 0, 0.15).toFixed(2)}`);
    } else {
      const lit1 = (t) => lights(t).filter((r) => r[1] > 0.4).length;
      const [early, late] = [lit1(0.04), lit1(RUN.piece * 4)];
      assert.ok(early > 0 && late > early * 1.5, `basin after basin: ${early} lit, then ${late}`);
    }
  }
});

await ok('cave_the_flight_is_clear_in_every_form_and_between_them', async () => {
  if (!drawn) { apart(import.meta.url, 'cave', 'cave_the_flight_is_clear'); return; }
  if (drawn !== 'cave') return;
  const { sceneOf } = await import('./fixtures/kind-scene.mjs');
  const { TUBE_SHOTS } = await import(`${VG}motion.js`);
  const { createSoftGl } = await import('./fixtures/soft-gl.mjs');
  const scene = await sceneOf('cave', 3);
  const { T, S, ctx } = scene;
  const { default: kind } = await import(`${VG}proto/kind-cave.js`);
  await (await import(`${VG}proto/places.js`)).loadPlaces();
  const { build } = kind;
  const asked = {};
  kind.build = (kit, seed, random, names, mood) => {
    const made = build.call(kind, kit, seed, random, asked.names, mood);
    const { update } = made;
    made.update = (s, k) => { s.form = asked.form; s.far = 1; update.call(made, s, k); };
    return made;
  };
  const only1 = { 'cave-giants': 'crystals', 'cave-bosses': 'crystals' };
  let i = 0;
  let near = Infinity;
  for (const [a, b] of pairs(Object.keys(cave.FORMS))) {
    asked.names = [a, b];
    asked.form = 0;
    for (const seed of [i * 7 + 1, i * 7 + 40]) {
      scene.force = { shot: TUBE_SHOTS[i % TUBE_SHOTS.length] };
      i++;
      scene.build(seed, 'cave');
      const { s, made } = scene.worlds.module.probe();
      let front = -Infinity;
      scene.fly(8, {
        dt: 1 / 20,
        each: (rig, t) => {
          asked.form = Math.min(1, Math.max(0, (t - 0.8) / 6));
          const at = [s.x - s.path(s.z) - s.axisX, s.y - s.axisY, s.z];
          assert.ok(!made.solid(...at), `${a} to ${b}, seed ${seed}, ${scene.force.shot}, form ${s.form.toFixed(2)}: the camera is clear (${at.map((v) => v.toFixed(1))})`);
          const f = made.numbers.front.value;
          if (s.form > 0 && s.form < 1) { assert.ok(f - (s.ref ?? s.z) > front, 'the second form comes nearer all the time'); front = f - (s.ref ?? s.z); near = Math.min(near, Math.abs(f - s.z)); }
          for (const mesh of made.objects) {
            const its = Object.entries(only1).find(([word]) => mesh.name.endsWith(word))?.[1];
            if (its && ![a, b].includes(its)) assert.fail(`${a} to ${b}: ${mesh.name} is made`);
            if (its && ((its === b && s.form === 0) || (its === a && s.form === 1))) assert.equal(mesh.geometry.drawRange.count, 0, `${a} to ${b} at ${s.form}: ${mesh.name} is not drawn`);
          }
        },
      });
      assert.equal(s.form, 1);
      if (i % 4 !== 1) continue;
      // every corner of what stands has a place, and none is at the camera
      ctx.scene.updateMatrixWorld(true);
      const gl = createSoftGl({ T, S, width: 64, height: 36 });
      const { x, y, z } = ctx.camera.position;
      let nearest = Infinity;
      for (const mesh of made.objects) {
        if (mesh.geometry.drawRange.count === 0 || mesh.material.transparent || /dome/.test(mesh.material.name)) continue;
        const V = cornersOf(gl, mesh, ctx);
        for (let k = 0; k < V.count; k++) { const q = V.at(k); assert.ok(q.every(Number.isFinite), `${b}: ${mesh.material.name} has a place`); nearest = Math.min(nearest, Math.hypot(q[0] - x, q[1] - y, q[2] - z)); }
      }
      assert.ok(nearest > 0.7, `${a} to ${b}: ${nearest.toFixed(2)} from the camera`);
      console.log(`     ${a} to ${b}: nearest ${nearest.toFixed(1)}`);
    }
  }
  assert.ok(near < 12, `the front passes the flight (${near.toFixed(1)})`);
  kind.build = build;
});

await ok('cave_each_beat_of_the_shafts_lights_an_opening_of_the_river_that_lies_ahead', async () => {
  if (!drawn) { apart(import.meta.url, 'cave', 'cave_each_beat_of_the_shafts'); return; }
  if (drawn !== 'cave') return;
  const { sceneOf } = await import('./fixtures/kind-scene.mjs');
  const scene = await sceneOf('cave', 3);
  const { default: kind } = await import(`${VG}proto/kind-cave.js`);
  const { build } = kind;
  let kit = null;
  kind.build = (k, seed, random, names, mood) => { kit = k; return build.call(kind, k, seed, random, ['river', 'ice'], mood); };
  scene.build(5, 'cave');
  kind.build = build;
  scene.fly(0.2, { dt: 1 / 20 });
  const { s, made } = scene.worlds.module.probe();
  // the strokes by hand, with no other light: `[the brightest one's way ahead, its light]`, and what one behind the flight has of it
  Object.assign(made.cave, { step() {}, on: 1, out: 1e4, one: 0 });
  made.cave.level.fill(0);
  s.form = 0;
  const from = s.z;
  const lit = (...shaft) => {
    made.cave.shaft.set(shaft);
    made.update(s, kit);
    const beams = [0, 1, 2].map((i) => ({ ahead: s.z - kit.beamAt[i].y, k: kit.beamAt[i].w })).filter((b) => b.k > 0);
    return { most: beams.reduce((a, b) => (b.k > (a?.k ?? 0) ? b : a), null), behind: Math.max(0, ...beams.filter((b) => b.ahead <= 0).map((b) => b.k)), of: beams.length };
  };
  for (let z = from; z > from - 320; z -= 4) {
    s.z = z;
    const [one, two, three, all] = [lit(1, 0, 0), lit(0, 1, 0), lit(0, 0, 1), lit(1, 1, 1)];
    for (const [i, beat] of [one, two, three].entries()) assert.ok(beat.most?.ahead > 0 && beat.behind === 0, `shaft ${i} at ${z.toFixed(0)}: ${JSON.stringify(beat)}`);
    assert.ok(one.most.ahead < two.most.ahead && three.most.ahead !== two.most.ahead, 'each beat has another than the one before');
    assert.equal(all.of, 3, 'and all of them are lit together');
  }
});

assert.ok(n > 0, 'no such case');
console.log(`voidgarden-forms5.mjs: ${n} ok`);
