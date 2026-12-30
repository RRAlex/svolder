/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The builds of the whirlpool and of the frozen waves (themes/voidgarden/proto/whirl*.js, waves*.js) in plain node: which one a visit gets, by its
// seed and by the music, over made-up songs too; the proportions and what in the music brings each; the second build that comes and goes back as it
// came, whole on a bar's one; and both places flown through their parts, their acts and the change in the camera's shots: over the water, nothing in the
// way, no material made again, nothing drawn of a build that is not there.
//   node voidgarden-forms7.mjs [word ...]      (the cases whose names hold one of the words; all with none. LANDS_FULL: every pair at four seeds)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cases, n } from './tally.mjs';

const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).pathname;
if (process.env.FORMS_SCENE) {
  await inAPage(...process.env.FORMS_SCENE.split(','));
  process.exit(0);
}
globalThis.location = { search: '' };
const { part, playRhythm, songOf } = await import('./fixtures/rhythm-songs.mjs');
const { BEAT, CHORDS, beginsEvenly, bringsItsOwn, heardIn, mean, music, nothing, pairs, seedsOf: seeds, visitOf } = await import('./fixtures/forms-of.mjs');
const { TURN, pairOf } = await import(`${VG}proto/forms.js`);
const { MEASURES, moodFor } = await import(`${VG}proto/mood.js`);
const { createScore } = await import(`${VG}proto/score.js`);
const { mulberry } = await import(`${VG}rng.js`);
const { createTimewarp } = await import(`${VG}vj/timewarp.js`);
const { createV } = await import(`${VG}vj/state.js`);
const numbers = { whirl: await import(`${VG}proto/whirl-forms.js`), waves: await import(`${VG}proto/waves-forms.js`) };
const lands = { whirl: (await import(`${VG}proto/whirl.js`)).land, waves: (await import(`${VG}proto/waves.js`)).land };

const { ok } = cases(process.argv.slice(2));
const placeOf = (word) => ({ name: word, forms: lands[word].forms });
const percent = (v) => `${(v * 100).toFixed(0)} %`;

// ------------------------------------------------------------------ the builds and the music
ok('with_nothing_heard_every_build_begins_a_sixth_to_a_third_of_the_visits', () => {
  for (const word of Object.keys(lands)) beginsEvenly(placeOf(word), 0.33, (first) => console.log(`     ${word}: ${Object.entries(first).map(([k, v]) => `${k} ${percent(v)}`).join(', ')}`));
});

ok('the_music_a_build_is_for_brings_it', () => { for (const word of Object.keys(lands)) bringsItsOwn(placeOf(word)); });

const MINOR = [[0, 3, 7], [5, 8, 0], [7, 10, 2], [0, 3, 7]];
/** Songs that the builds' measures were not fitted to. */
const FRESH = {
  ballad: [74, ['a', 40, 0.12, { ...BEAT, hat: '..x...x...x...x.', chords: CHORDS, deep: 8 }]],
  techno: [138, ['a', 40, 0.24, { ...BEAT, hat: 'xxxxxxxxxxxxxxxx', deep: 22 }]],
  waltz: [104, ['a', 40, 0.1, { kick: 'x.....x.....x...', chords: MINOR }]],
  trap: [70, ['a', 40, 0.2, { kick: 'x.....x.........', snare: '........x.......', hat: 'xxxxxxxxxxxxxxxx', deep: 34 }]],
  bright: [128, ['a', 40, 0.08, { ...BEAT, hat: 'xxxxxxxxxxxxxxxx' }]],
};
ok('over_songs_they_were_not_fitted_to_every_build_is_shown', () => {
  const heard = Object.entries(FRESH).map(([name, [bpm, ...parts]]) => heardIn(songOf({ bpm, parts: parts.map((p) => part(...p)) }, name), 7));
  for (const word of Object.keys(lands)) {
    const names = Object.keys(lands[word].forms);
    const [first, shown] = [0, 0].map(() => Object.fromEntries(names.map((k) => [k, 0])));
    for (const rows of heard) {
      assert.ok(rows.length >= 3, `known for ${rows.length} times eight bars`);
      for (const mood of rows) for (const seed of seeds(24)) {
        const pair = pairOf(placeOf(word), seed, moodFor({}, mood, seed), null).names;
        first[pair[0]] += 1 / (24 * rows.length * heard.length);
        for (const k of pair) shown[k] += 1 / (24 * rows.length * heard.length);
      }
    }
    console.log(`     ${word} begins as ${names.map((k) => `${k} ${percent(first[k])}`).join(', ')}; there at all: ${names.map((k) => percent(shown[k])).join(', ')}`);
    for (const k of names) assert.ok(first[k] < 0.6 && shown[k] > 0.15, `${word}: ${k} begins ${percent(first[k])}, is there in ${percent(shown[k])}`);
  }
});

ok('the_proportions_follow_the_music_and_the_seed_bends_them_a_little', () => {
  for (const [word, { PROPORTIONS, planOf }] of Object.entries(numbers)) {
    assert.ok(new Set(Object.values(PROPORTIONS).map((row) => row[2])).size >= 5, `${word}: five measures of the music at the least`);
    for (const [key, [a, b, measure, why]] of Object.entries(PROPORTIONS)) {
      assert.ok(MEASURES.includes(measure) && why.length > 8, `${word} ${key}: a measure and a reason`);
      const at = (v) => seeds(60).map((seed) => planOf(mulberry(seed), null, music({ [measure]: v }, seed))[key]);
      const [low, high] = [mean(at(0.05)), mean(at(0.95))];
      assert.ok((high - low) / (b - a) > 0.7, `${word} ${key} goes with ${measure}: ${low.toFixed(2)} to ${high.toFixed(2)}`);
      for (const v of at(0.5)) assert.ok(Math.abs(v - (a + b) / 2) <= 0.13 * Math.abs(b - a), `${word} ${key}: the seed bends it a little (${v})`);
      assert.deepEqual(at(0.3), at(0.3), 'the same song and seed, the same place');
    }
  }
  // of two whirls the one has the light in it in a major key, the other in a minor
  const lit = (minor) => seeds(100).filter((seed) => numbers.whirl.planOf(mulberry(seed), null, music({ minor }, seed)).litFirst).length;
  assert.ok(lit(0) === 100 && lit(1) === 0 && lit(0.5) > 25 && lit(0.5) < 75, `${lit(0)}, ${lit(0.5)}, ${lit(1)}`);
});

// ------------------------------------------------------------------ the change inside a visit
ok('the_second_build_only_comes_and_goes_back_as_it_came', () => {
  for (const word of Object.keys(lands)) {
    const names = Object.keys(lands[word].forms);
    for (const pair of pairs(names)) {
      const { P, s } = visitOf(lands[word], 31.7, pair);
      const depths = word === 'waves' ? Array.from({ length: 30 }, (_, i) => i * 10) : [0];
      const share = (form, gone) => { s.form = form; return word === 'waves' ? numbers.waves.sharesAt(P, s, gone) : numbers.whirl.sharesOf(P, s); };
      const read = (form) => depths.map((gone) => share(form, gone)[names.indexOf(pair[1])]);
      const way = Array.from({ length: 41 }, (_, i) => read(i / 40));
      const what = pair.join(' to ');
      assert.ok(way[0].every((v) => v === 0) && way[40].every((v) => v === 1), `${what}: none of it before, all of it after`);
      for (let k = 1; k <= 40; k++) for (let i = 0; i < depths.length; i++) assert.ok(way[k][i] >= way[k - 1][i] - 1e-9 && way[k][i] - way[k - 1][i] < 0.12, `${what}: it only comes, and evenly`);
      for (let k = 40; k >= 0; k -= 5) assert.deepEqual(read(k / 40), way[k], `${what}: back it is as it was`);
      for (const gone of depths) assert.ok(Math.abs(share(0.4, gone).reduce((a, b) => a + b) - 1) < 1e-9, `${what}: the two are all of it`);
      if (word === 'waves') assert.ok(way[16][0] < 0.1 && way[16].at(-1) > 0.6, `${what}: it comes from afar`);
      if (word === 'waves' && pair.includes('ice')) {
        // the plates come and go with the ice, beside a tunnel only while less than half of it stands: both at once are the dearest picture of the place
        const up = Array.from({ length: 41 }, (_, i) => depths.map((gone) => numbers.waves.platesAt(P, { ...s, form: i / 40 }, gone)));
        const [before, after] = pair[1] === 'ice' ? [0, 1] : [1, 0];
        assert.ok(up[0].every((v) => v === before) && up[40].every((v) => v === after), `${what}: the plates`);
        for (let k = 1; k <= 40; k++) for (let i = 0; i < depths.length; i++) assert.ok((up[k][i] - up[k - 1][i]) * (after - before) >= -1e-9 && Math.abs(up[k][i] - up[k - 1][i]) < 0.2, `${what}: the plates evenly`);
        if (pair.includes('tunnel')) assert.ok(up.slice(pair[1] === 'ice' ? 0 : 20, pair[1] === 'ice' ? 21 : 41).flat().every((v) => v === 0), `${what}: no plate in the tunnel's half`);
        else for (let k = 0; k <= 40; k++) for (let i = 0; i < depths.length; i++) assert.ok(Math.abs(up[k][i] - share(k / 40, depths[i])[names.indexOf('ice')]) < 1e-9, `${what}: as much of them as of the ice`);
      }
    }
  }
  // a small change of the music brings a smaller one
  for (const [word, big] of [['whirl', (s) => numbers.whirl.sizeOf({ forms: ['funnel', 'ring'] }, 'ring', s)], ['waves', (s) => numbers.waves.sizeOf({}, s)]]) assert.ok(big({ far: 1 }) === 1 && big({ far: TURN.least }) < 0.8 && big({ far: 0.7 }) < 1, word);
});

ok('the_change_is_whole_on_a_bar_s_one_and_runs_back_with_the_time', () => {
  const song = songOf({ bpm: 124, parts: [part('verse', 26, 0.12, { ...BEAT, hat: '..x...x...x...x.' }), part('drop', 16, 0.3, { ...BEAT, hat: 'x.x.x.x.x.x.x.x.' })] }, 'forms7');
  const Q = createScore();
  const { P, s } = visitOf(lands.waves, 5, ['hang', 'ice']);
  const near = () => { s.form = Q.form; return numbers.waves.sharesAt(P, s, 0)[3]; };
  const past = [];
  let whole = null;
  let back = 0;
  let begun = false;
  playRhythm(song, {
    each({ t, dt, V, rhythm, events, values, raw, director, harmony }) {
      const frame = { dt, u: { time: t, loud: values.loud, light: 1 }, director: { ...director, one: { ...director.one, sure: 0.8 } }, vj: V, rhythm: rhythm.out, events, cues: {}, live: { raw, harmony } };
      const bar = (t * song.bpm) / 240;
      if (!begun && bar >= 14) { begun = true; Q.visit(true, 5); }
      Q.step(frame);
      past.push({ t, form: Q.form, share: near() });
      if (Q.form >= 1 && whole === null) whole = bar;
      if (Q.form > 0.45 && Q.form < 0.9 && back < 3 && past.length % 30 === 0) {
        const then = past.findLast((p) => p.t <= t - 0.7 + 1e-9);
        Q.step({ ...frame, dt: 0, events: [], u: { ...frame.u, time: then.t } });
        assert.ok(Math.abs(Q.form - then.form) < 0.03 && Math.abs(near() - then.share) < 0.09, `0.7 s back it is as it was: ${Q.form.toFixed(3)} for ${then.form.toFixed(3)}`);
        assert.ok(past.at(-1).form - then.form > 0.05, 'and it had gone on');
        back++;
        Q.step({ ...frame, dt: 0, events: [] });
      }
    },
  });
  assert.ok(whole !== null && Math.abs(whole - Math.round(whole)) < 0.02, `whole on bar ${whole?.toFixed(3)}`);
  assert.ok(back >= 2, `${back} times taken back`);
});

ok('a_rise_in_the_ring_of_rocks_stays_under_the_arches', () => {
  let [least, most, cut] = [Infinity, 0, 0];
  for (const seed of seeds(6)) for (const speed of [9, 18, 30]) for (let from = 0; from < 82; from += 9) {
    const { P, s } = visitOf(lands.whirl, seed, ['ring', 'funnel']);
    P.shares = numbers.whirl.sharesOf(P, s);
    const V = createV();
    V.level = 1;
    Object.assign(V.moment, { kind: 'rise', dur: 7.7, k: 1, seed: (seed * 0.137 + from * 0.011) % 1, age: 0 });
    const tw = createTimewarp();
    const terrain = { place: 'whirl', height: (x, z) => lands.whirl.height(P, s, x, z), blocked: (x, y, z) => lands.whirl.blocked(P, s, x, y, z) };
    let top = 0;
    for (let i = 0; i <= 231; i++) {
      const z = -from - (speed * i) / 30;
      Object.assign(s, { x: P.line(z), z, t: i / 30 });
      V.moment.age = i / 30;
      const cam = { x: s.x, y: 14, z, lookX: P.line(z - 40), lookY: 8, lookZ: z - 40, fov: 55, roll: 0, aspect: 1.6, dist: 1, anchorY: 14, anchorZ: z };
      const at = tw.step(1 / 30, { cam, u: { time: i / 30, gt: i / 30 }, t: i / 30, V, events: [], terrain }).cam;
      top = Math.max(top, at.y);
      assert.ok(!lands.whirl.solid(P, s, at.x, at.y, at.z), `seed ${seed}, ${speed} a second, from ${from}: in an arch ${at.y.toFixed(1)} up after ${(i / 30).toFixed(1)} s`);
    }
    if (top < 14 + 36) cut++;
    least = Math.min(least, top);
    most = Math.max(most, top);
  }
  assert.ok(least > 14 + 12, `it still rises: ${least.toFixed(1)}`);
  console.log(`     the rise goes ${least.toFixed(0)} to ${most.toFixed(0)} up, lower than it would in ${percent(cut / 180)}`);
});

// ------------------------------------------------------------------ in the page's own runtime
const FLOWN = process.env.LANDS_FULL ? Object.entries(lands).flatMap(([word, land]) => pairs(Object.keys(land.forms)).map((pair) => [word, pair.join('-')]))
  : [['whirl', 'funnel-ring'], ['whirl', 'pair-spout'], ['waves', 'hang-tunnel'], ['waves', 'tunnel-swell'], ['waves', 'tunnel-ice'], ['waves', 'swell-ice']];
for (const [word, form] of FLOWN) {
  ok(`${word}_${form}_flown_through_its_parts_and_its_change`, () => {
    // (in a process of its own: a page's modules read its address once, when they are loaded)
    const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, FORMS_SCENE: `${word},${form}` }, encoding: 'utf8', timeout: 900000 });
    assert.notEqual(run.error?.code, 'ETIMEDOUT', 'not flown within 15 minutes: the machine is too busy, nothing is known');
    assert.equal(run.status, 0, run.stderr.split('\n').slice(0, 14).join('\n'));
    process.stdout.write(run.stdout);
  });
}

assert.ok(n > 0, 'no such case');
console.log(`voidgarden-forms7.mjs: ${n} ok`);

async function inAPage(word, form) {
  const { sceneOf } = await import('./fixtures/land-scene.mjs');
  const { createSoftGl } = await import('./fixtures/soft-gl.mjs');
  let search = `?vg-debug=form:${form}`;
  Object.defineProperty(globalThis, 'location', { configurable: true, get: () => ({ search }), set: (x) => { search = `${x.search},form:${form}`; } });
  const scene = await sceneOf(word, 3);
  const { platesTurn } = await import(`${VG}proto/waves-forms.js`);
  const { ctx, worlds, T, S } = scene;
  const { land } = worlds.module.probe();
  // (a long list of faces handed over as a plain array is copied number by number, a frame and more: none is)
  const long = [];
  const setIndex = T.BufferGeometry.prototype.setIndex;
  T.BufferGeometry.prototype.setIndex = function typed(index) {
    if (Array.isArray(index) && index.length > 1e5) long.push(index.length);
    return setIndex.call(this, index);
  };
  const [first, second] = form.split('-');
  const mine = () => ctx.scene.children.filter((o) => o.material?.name?.startsWith('land-'));
  const keys = () => mine().map((o) => [o.uuid, o.material.uuid, o.material.version, o.material.customProgramCacheKey()].join());
  /** What only one build has. */
  const OWN = { ring: /rocks$/, spout: /spout$/, pair: /wall(spray)?$/, ice: /plates$/, swell: /low$/ };
  let share = 0;
  let to = 0;
  let level = 1;
  const held = { part: 'groove' };
  const step = worlds.update;
  worlds.update = (frame) => {
    // (as fast as four bars of a song let it)
    share += Math.max(-0.16 * frame.dt, Math.min(0.16 * frame.dt, to - share));
    return step.call(worlds, { ...frame, vj: { part: held.part, partHeld: true, level }, u: { ...frame.u, loud: 0.6, light: level } });
  };
  const pin = () => Object.defineProperty(ctx.score, 'form', { configurable: true, enumerable: true, get: () => share, set() {} });
  let made = null;
  let least = Infinity;
  let leastAt = '';
  let nearest = Infinity;
  let what = '';
  let over = Infinity;
  const acts = new Set();
  const here = () => { const { P } = worlds.module.probe(); return `${P.play.acts.drop > 0 ? P.play.acts.on : held.part}, ${share.toFixed(2)} of the way`; };
  /** What is drawn now: where its corners are, and nothing of a build that is not there. */
  const look = () => {
    ctx.scene.updateMatrixWorld(true);
    ctx.camera.updateMatrixWorld(true);
    const gl = createSoftGl({ T, S, width: 64, height: 36 });
    const { x, y, z } = ctx.camera.position;
    for (const [name, mark] of Object.entries(OWN)) for (const mesh of mine().filter((o) => mark.test(o.material.name))) {
      const k = name === 'ice' ? platesTurn({ forms: [first, second] }, share) : share;
      const there = (name === first && k < 1) || (name === second && k > 0);
      assert.equal(mesh.geometry.drawRange.count > 0, there, `${mesh.material.name} in ${here()}`);
    }
    // the one sheet of the water holds the second whirl's corners after the first's: drawn only while the pair is there
    if (word === 'whirl' && (first === 'pair' || second === 'pair')) {
      const net = mine().find((o) => o.material.name === 'land-whirl');
      const there = (first === 'pair' && share < 1) || (second === 'pair' && share > 0);
      assert.equal(net.geometry.drawRange.count, there ? Infinity : net.geometry.index.count / 2, `the sheet in ${here()}`);
    }
    let top = -Infinity;
    for (const mesh of mine()) {
      if (mesh.geometry.drawRange.count === 0) continue;
      const V = gl.vertices(mesh, ctx.camera, ctx.scene);
      const vary = V.prog.vs.outs.find((o) => /At$/.test(o.name));
      for (const k of ['pow', 'sqrt', 'log', 'normalize', 'nan']) assert.equal(gl.bad[k], 0, `${here()}: ${mesh.material.name}: ${k} of a number it is not defined for`);
      if (mesh.material.transparent) continue; // (spray and light may touch the camera)
      const water = /land-(whirl|waves)$/.test(mesh.material.name);
      for (let i = 0; i < V.n * V.inst; i++) {
        const o = i * V.stride + 4 + vary.at;
        const [px, py, pz] = [V.out[o], V.out[o + 1], V.out[o + 2]];
        assert.ok(Number.isFinite(px + py + pz), `${here()}: every corner of ${mesh.material.name} has a place`);
        const d = Math.hypot(px - x, py - y, pz - z);
        if (d < nearest) { nearest = d; what = `${mesh.material.name}, ${here()}`; }
        if (water && Math.hypot(px - x, pz - z) < 3 && py < y + 6) top = Math.max(top, py);
      }
    }
    over = Math.min(over, y - top);
    assert.ok(y - top > 1, `${here()}: the camera is ${(y - top).toFixed(1)} over the water that is drawn`);
  };
  const during = (part_, form1, seconds, looks) => {
    held.part = part_;
    to = form1;
    scene.fly(seconds, {
      each: (rig, t, frame) => {
        const { P, s } = worlds.module.probe();
        const { x, y, z } = frame.cam;
        const h = land.height(P, s, x, z, 3);
        const at = `seed ${scene.seed}, ${scene.force?.shot ?? 'its own shots'}, ${here()}: the camera, ${(x - P.line(z)).toFixed(1)} across and ${y.toFixed(1)} up`;
        assert.ok(Number.isFinite(h) && y > h + 0.2, `${at}, is over the water at ${h.toFixed(1)}`);
        assert.ok(!land.solid(P, s, x, y, z), `${at}, has nothing in its way`);
        if (y - h < least) { least = y - h; leastAt = here(); }
      },
    });
    acts.add(here().split(',')[0]);
    assert.deepEqual(keys(), made, `no material is made again, ${here()}`);
    if (looks) look();
  };
  const full = Boolean(process.env.LANDS_FULL);
  // (23: a fast shot stands over the crest as the tunnel closes)
  for (const [i, seed] of [...(full ? [3, 8, 17, 26] : [3, 17]), ...(form === 'hang-tunnel' ? [23] : [])].entries()) {
    for (const shot of full || i === 0 ? [null, 'orbit', 'aerial', 'skim'] : [null, 'skim']) {
      const looks = i === 0 && shot === null;
      scene.force = shot ? { shot } : null;
      share = 0;
      to = 0;
      scene.seed = seed;
      scene.build(seed);
      pin();
      made = keys();
      // the acts of the first build, the change, the acts of the second; what is drawn is looked at once in each part and halfway
      for (const form1 of [0, 1]) {
        during('groove', form1, 3.2, looks);
        during('groove', form1, form1 ? 4 : 0.5, looks && form1);
        during('build', form1, 4, looks && form1);
        for (let k = 0; k < 5; k++) during('drop', form1, k ? 1.94 : 2.3, looks && k % 2 === form1);
        during('break', form1, 3, looks && !form1);
      }
    }
  }
  assert.ok(acts.size >= 7, [...acts].join());
  assert.deepEqual(long, [], 'no long list of faces is a plain array');
  assert.ok(nearest > 1.2, `the nearest is ${nearest.toFixed(1)} from the camera: ${what}`);
  // Motion still: the water stands, nothing answers
  level = 0;
  share = 0;
  to = 0;
  scene.build(3);
  pin();
  scene.fly(1);
  const { P } = worlds.module.probe();
  const pose = [...P.play.pose];
  const moved = [P.play.spin, P.play.time];
  scene.fly(1);
  assert.ok(P.play.pose.every((v, i) => Math.abs(v - pose[i]) < 1e-3) && P.play.acts.drop === 0, 'still, it stands as it is');
  if (word === 'whirl') assert.ok(Math.abs(P.play.spin - moved[0]) < 1e-3, 'and the water does not turn');
  console.log(`     ${word} ${form}: ${[...acts].join(', ')}; at least ${least.toFixed(1)} over the water the flight reads (${leastAt}), ${over.toFixed(1)} over the water drawn; the nearest ${nearest.toFixed(1)} away (${what})`);
}
