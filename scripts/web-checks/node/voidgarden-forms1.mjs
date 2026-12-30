/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The arches and the clouds in plain node: the four builds of each and what in the music chooses and measures them (themes/voidgarden/proto/
// arches-plan.js, clouds-plan.js), what they play in each part of a song (arches-play.js, clouds-play.js) over a made-up song with the real
// director, VJ and rhythm, how far a visit's own change goes, and both places flown through the parts and the acts in the page's own runtime.
//   node voidgarden-forms1.mjs      (ACTS_ONLY=<part of a case's name>: that one alone; LANDS_FULL: both places flown at three seeds)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cases, n } from './tally.mjs';

const V = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).pathname;
if (process.env.ACTS_SCENE) {
  await inAPage(...process.env.ACTS_SCENE.split(','));
  process.exit(0);
}

const { part, playRhythm, songOf } = await import('./fixtures/rhythm-songs.mjs');
const { music, seedsOf } = await import('./fixtures/forms-of.mjs');
const { SCORE, createScore } = await import(`${V}proto/score.js`);
const { TURN, pairOf } = await import(`${V}proto/forms.js`);
const { MEASURES, moodOf } = await import(`${V}proto/mood.js`);
const { mulberry } = await import(`${V}rng.js`);
const plans = { arches: await import(`${V}proto/arches-plan.js`), clouds: await import(`${V}proto/clouds-plan.js`) };
const plays = { arches: await import(`${V}proto/arches-play.js`), clouds: await import(`${V}proto/clouds-play.js`) };

const { ok } = cases(process.env.ACTS_ONLY);
const seeds = (count) => seedsOf(count, 100);

// ------------------------------------------------------------------ the builds and the music
for (const [word, { FORMS, TABLE, proportions }] of Object.entries(plans)) {
  ok(`${word}_every_build_has_its_music`, () => {
    const place = { name: word, forms: FORMS };
    const words = Object.keys(FORMS);
    assert.equal(words.length, 4);
    // the music a build is for brings it, whatever the seed
    for (const [name, { by }] of Object.entries(FORMS)) {
      const heard = Object.fromEntries(Object.entries(by).map(([key, v]) => [key, 0.1 + 0.8 * v]));
      const won = seeds(200).filter((seed) => pairOf(place, seed, music(heard, seed)).names[0] === name).length;
      assert.equal(won, 200, `${name} begins ${won} of 200 visits to its own music`);
    }
    // with nothing heard all four are drawn, none much oftener, and the second is another
    const first = {};
    for (const seed of seeds(2000)) {
      const { names: [a, b] } = pairOf(place, seed, moodOf(null, seed));
      assert.notEqual(a, b);
      first[a] = (first[a] ?? 0) + 1;
    }
    for (const name of words) assert.ok(first[name] > 240 && first[name] < 800, `${name} begins ${first[name]} of 2000 visits`);
  });

  ok(`${word}_every_measure_of_the_music_moves_its_numbers`, () => {
    const used = new Set(Object.values(TABLE).map(([, , by]) => by));
    for (const by of used) assert.ok(MEASURES.includes(by), `${by} is a measure of the music`);
    assert.ok(used.size >= 5, [...used].join());
    for (const by of used) {
      const at = (v) => proportions(music({ [by]: v }), mulberry(5));
      const [low, high] = [at(0.05), at(0.95)];
      for (const [name, [from, to, own]] of Object.entries(TABLE)) {
        const moved = (high[name] - low[name]) / (to - from);
        if (own === by) assert.ok(moved > 0.6, `${name} goes ${(moved * 100).toFixed(0)} % of its way with ${by}`);
        else assert.equal(high[name], low[name], `${name} is not ${by}'s`);
      }
    }
    assert.deepEqual(proportions(music({ bass: 0.7 }), mulberry(5)), proportions(music({ bass: 0.7 }), mulberry(5)), 'the same song and seed, the same numbers');
  });
}

// ------------------------------------------------------------------ the acts
const BEAT = Object.freeze({ kick: 'x...x...x...x...', snare: '....x.......x...', hat: '..x...x...x...x.' });
/** A song with all the parts: the beat goes along, a break, a climb that ends in a beat of nothing, a drop, a break. */
const SONG = songOf({
  bpm: 124,
  parts: [
    part('verse', 12, 0.13, BEAT), part('break', 8, 0.05, {}), part('build', 9, 0.08, { to: 0.16, snare: 'x.x.x.x.x.x.x.x.', hat: 'x.x.x.x.x.x.x.x.' }), part('stop', 1, 0, {}),
    part('drop', 16, 0.3, BEAT), part('break', 8, 0.04, {}),
  ],
}, 'forms1');
const DROP = 30;
const SPEED = 9; // (units a second of the flight)

function play(song, { place, each = null, level = 1, dt = 1 / 60 }) {
  const Q = createScore();
  const beatS = 60 / song.bpm;
  playRhythm(song, {
    level, dt,
    each({ t, dt: step, V: vj, rhythm, events, values, raw, director }) {
      const frame = { dt: step, u: { time: t, loud: values.loud, light: level }, director, vj, rhythm: rhythm.out, events, cues: {}, live: { raw } };
      Q.step(frame);
      place.step(Q);
      each?.({ t, dt: step, bar: t / beatS / 4, beatS, Q, frame });
    },
  });
}

const row5 = [0, 0, 0, 0, 0];
const flying = (Q) => ({ z: -SPEED * Q.now, t: Q.now });
/** What a play says at a moment as one row of numbers, each about 1 at its largest step. */
const SHOWN = {
  arches: (p, Q) => [...p.pose, p.swing / 3, p.hop, p.nod, p.hang, ...[0, 3, 6].flatMap((i) => [...p.cell(i, row5)]), ...[4, 5, 6, 7, 8].map((i) => p.flare(i, Q, 8) / 2)],
  clouds: (p, Q) => [...p.pose.map((v, i) => (plays.clouds.POSE[i] === 'rise' ? v / 25 : v)), p.hop, p.wider, ...p.lights(Q, flying(Q)).slice(0, 3).map((l) => l.power / 2)],
};

for (const [word, { FIGURES, PARTS, POSE, createPlay }] of Object.entries(plays)) {
  const row = SHOWN[word];
  ok(`${word}_holds_with_the_time_and_runs_back`, () => {
    const place = createPlay(5);
    const past = [];
    let checked = 0;
    let moved = 0;
    let worst = 0;
    play(SONG, {
      place,
      each({ t, Q, frame }) {
        const now = row(place, Q);
        past.push({ t, row: now });
        if (past.length > 200) past.shift();
        if (Math.round(t * 60) % 170 !== 0 || t < 1) return;
        const still = { ...frame, dt: 0, events: [] };
        const off = (a) => Math.max(...row(place, Q).map((v, i) => Math.abs(v - a[i])));
        for (let k = 0; k < 3; k++) { Q.step(still); place.step(Q); }
        // (the score holds at its last frame: a break lets go by up to 0.05 in one)
        assert.ok(off(now) < 0.05, `held time holds it (${off(now)}: number ${row(place, Q).map((v, i) => Math.abs(v - now[i])).indexOf(off(now))})`);
        const then = past.findLast((p) => p.t <= t - 0.7 + 1e-9);
        Q.step({ ...still, u: { ...frame.u, time: then.t } });
        place.step(Q);
        moved = Math.max(moved, ...now.map((v, i) => Math.abs(v - then.row[i])));
        worst = Math.max(worst, off(then.row));
        assert.ok(off(then.row) < 0.6, `time that runs back takes it back (${off(then.row).toFixed(3)} off at ${t.toFixed(1)} s)`);
        checked++;
        Q.step({ ...still, dt: frame.dt });
        place.step(Q);
      },
    });
    console.log(`   ${word}: ${checked} times taken back 0.7 s, ${worst.toFixed(3)} off at most, where it had moved by up to ${moved.toFixed(1)}`);
    assert.ok(checked > 20 && moved > 0.9, `${checked} times, ${moved.toFixed(1)} apart`);
  });

  ok(`${word}_is_as_it_was_without_a_beat_and_answers_nothing_on_still`, () => {
    const quiet = songOf({ bpm: 90, parts: [part('verse', 12, 0.08, {})] }, 'quiet');
    for (const [song, level] of [[quiet, 1], [SONG, 0]]) {
      const place = createPlay(5);
      let looked = 0;
      play(song, {
        place, level,
        each({ t, Q }) {
          if (level > 0 && t < 20) return;
          looked++;
          place.pose.forEach((v, i) => assert.ok(Math.abs(v - PARTS.quiet[i]) < 1e-3, `${POSE[i]} is ${v}, ${PARTS.quiet[i]} at rest`));
          if (word === 'arches') assert.ok(Math.abs(place.swing) < 1e-3, `the lines hang still (${place.swing})`);
        },
      });
      assert.ok(looked > 700, `${looked} steps looked at`);
    }
  });

  ok(`${word}_no_two_pictures_are_alike`, () => {
    // (how the stones or the cloud stand: not the light, and not how a thing moves)
    const shape = { arches: ['loose', 'ring', 'spire', 'rays', 'stair'], clouds: ['rise', 'gap', 'wall', 'isles', 'cross', 'roll'] }[word];
    const all = Object.entries({ groove: PARTS.groove, build: PARTS.build, rest: PARTS.rest, ...FIGURES });
    const of = (p) => shape.map((k) => (k === 'rise' ? p[POSE.indexOf(k)] / 25 : p[POSE.indexOf(k)]));
    for (const [i, [a, p]] of all.entries()) for (const [b, q] of all.slice(i + 1)) {
      const far = Math.hypot(...of(p).map((v, k) => v - of(q)[k]));
      const light = Math.hypot(...['day', word === 'arches' ? 'fire' : 'one'].map((k) => p[POSE.indexOf(k)] - q[POSE.indexOf(k)]));
      assert.ok(far > 0.35 || light > 0.9, `${a} and ${b} are ${far.toFixed(2)} apart`);
    }
  });
}

/** How far a moment lies from the nearest written beat, ms. */
const offBeat = (t, beatS) => Math.abs(t - Math.round(t / beatS) * beatS) * 1000;

ok('the_arches_have_a_picture_for_each_part_and_land_on_the_beat', () => {
  const { K, createPlay } = plays.arches;
  const place = createPlay(5);
  const seen = {};
  const keep = (k, v) => { (seen[k] ??= []).push(v); };
  const home = {};
  const landed = [];
  const arches = new Set();
  let before = null;
  let hit = null;
  play(SONG, {
    place,
    each({ t, bar, beatS, Q }) {
      const p = place.pose;
      if (bar > 6 && bar < 11.5) {
        keep('swing', Math.abs(place.swing));
        for (let i = 0; i < 20; i++) if (place.flare(i, Q, 12) > 0.8) arches.add(i);
      }
      if (bar > 17 && bar < 19.5) { keep('restStill', p[K.still]); keep('restFire', p[K.fire]); keep('restSwing', Math.abs(place.swing)); }
      if (bar > 28.4 && bar < 28.95) { keep('loose', p[K.loose]); keep('dark', p[K.day]); }
      if (bar > 29.5 && bar < 29.95) keep('breath', Math.abs(place.swing));
      if (bar >= DROP && place.acts.drop === 1 && place.acts.first && place.acts.from === null) {
        hit ??= t;
        // (the moment each arch is whole, between two steps)
        for (let i = 0; i < 6; i++) if (home[i] === undefined && place.cell(i, row5)[0] < 0.004 * place.hang) home[i] = t;
      }
      // every shape whole on its beat, near and far
      const on = place.acts.drop === 1 && !place.acts.first ? place.acts.on : null;
      if (on && on !== before) { landed.push(t - place.acts.stood); const at = place.cell(6, row5); assert.ok(Math.abs(Math.max(...at.slice(1)) - (on === 'stand' ? 0 : 1)) < 0.12 || place.acts.go < 1.1, `${on} is whole to the end`); }
      before = on;
      keep('all', beatS);
    },
  });
  const mean = (k) => seen[k].reduce((a, b) => a + b, 0) / seen[k].length;
  const beatS = seen.all[0];
  const steps = [2, 3, 4, 5].map((i) => home[i]).filter((t) => t !== undefined);
  const offs = [...steps, ...landed].map((t) => offBeat(t, beatS));
  console.log(`   the arches: lines swing ${Math.max(...seen.swing).toFixed(1)} units, the light of the snares fell on ${arches.size} arches; ${(mean('loose') * 100).toFixed(0)} % loose at a build's end, the day ${mean('dark').toFixed(2)}; home ${((home[0] - hit) * 1000).toFixed(0)} ms after the hit, then an arch a beat; ${offs.length} landings, ${Math.max(...offs).toFixed(1)} ms from a beat at most`);
  assert.ok(Math.max(...seen.swing) > 1 && arches.size >= 4, 'the kick swings the lines, the snare walks from arch to arch');
  assert.ok(mean('loose') > 0.65 && mean('dark') < 0.55, 'a build takes them apart and the day away');
  assert.ok(Math.max(...seen.breath) < 0.35, `in the breath they stand (${Math.max(...seen.breath).toFixed(2)})`);
  assert.ok(home[0] - hit < 0.25 && home[1] - hit < 0.25, 'the nearest are back at the hit');
  assert.ok(steps.length >= 2, `${steps.length} arches come home after it`);
  for (let i = 1; i < steps.length; i++) assert.ok(Math.abs(steps[i] - steps[i - 1] - beatS) < 0.03, 'one a beat');
  assert.ok(landed.length >= 14 && Math.max(...offs) < 25, `${landed.length} acts, ${Math.max(...offs).toFixed(1)} ms off`);
  assert.ok(mean('restStill') > 0.7 && mean('restFire') < 0.45 && Math.max(...seen.restSwing) < 0.6, 'a break is still, its fires low');
});

ok('the_clouds_have_a_picture_for_each_part_and_land_on_the_beat', () => {
  const { K, createPlay } = plays.clouds;
  const place = createPlay(5);
  const seen = {};
  const keep = (k, v) => { (seen[k] ??= []).push(v); };
  const sides = new Set();
  const landed = [];
  let before = null;
  let open = null;
  let far = null;
  let hop = null;
  play(SONG, {
    place,
    each({ t, bar, beatS, Q }) {
      const p = place.pose;
      keep('all', beatS);
      if (bar > 4 && bar < 11.5) {
        const [kick] = place.lights(Q, flying(Q));
        if (Q.kicks[0].age > 0.03 && Q.kicks[0].age < 0.06) { keep('kick', kick.power); sides.add(Math.sign(Math.round(kick.x / 10))); }
      }
      if (bar > 28.4 && bar < 28.95) { keep('rise', p[K.rise]); keep('dark', p[K.day]); keep('near', p[K.near]); }
      if (bar > 17 && bar < 19.5) { keep('flat', p[K.swell]); keep('one', p[K.one]); keep('restRise', p[K.rise]); }
      if (bar >= DROP && Q.drop.on) {
        if (p[K.gap] > 0.95) open ??= t - Q.drop.at;
        if (open !== null && place.reach > 400) far ??= t - Q.drop.at;
      }
      if (bar > DROP + 1 && bar < DROP + 16 && place.acts.drop === 1) {
        // the rollers go on by one, the step ends on the beat
        const step = Math.floor(place.hop + 0.02);
        if (hop !== null && step > hop) landed.push(t);
        hop = step;
        if (Q.down < 0.05) keep('wide', place.wider);
      }
      const on = place.acts.drop === 1 && !place.acts.first ? place.acts.on : null;
      if (on && on !== before) landed.push(t - place.acts.stood);
      before = on;
    },
  });
  const mean = (k) => seen[k].reduce((a, b) => a + b, 0) / seen[k].length;
  const offs = landed.map((t) => offBeat(t, seen.all[0]));
  console.log(`   the clouds: the kicks light ${sides.size} sides (${mean('kick').toFixed(2)}); ${mean('rise').toFixed(0)} units up at a build's end, the day ${mean('dark').toFixed(2)}; open ${(open * 1000).toFixed(0)} ms after the hit and to the far end after ${(far * 1000).toFixed(0)}; ${offs.length} landings, ${Math.max(...offs).toFixed(1)} ms from a beat at most`);
  assert.ok(sides.size === 3 && mean('kick') > 0.2, 'the light walks left, right and ahead');
  assert.ok(mean('rise') > 15 && mean('dark') < 0.55 && mean('near') > 0.65, 'a build raises it and takes the day');
  assert.ok(open !== null && open < 0.35 && far !== null && far < 1.1 * seen.all[0], 'the drop tears it open to the far end within a beat');
  assert.ok(landed.length >= 40 && Math.max(...offs) < 25, `${landed.length} landings, ${Math.max(...offs).toFixed(1)} ms off`);
  assert.ok(Math.max(...seen.wide) > 0.8, 'what is open jumps wider on the one');
  assert.ok(mean('flat') < 0.45 && mean('one') > 0.85 && mean('restRise') < 4, 'a break is a flat sea and one light');
});

ok('an_act_has_the_score_s_own_beats', () => {
  // (Calm takes twice as long and goes half as far)
  for (const [word, { K, createPlay }] of Object.entries(plays)) {
    const most = {};
    for (const level of [1, 0.5]) {
      const place = createPlay(5);
      const at = [];
      let before = null;
      play(SONG, {
        place, level,
        each({ bar, Q }) {
          const on = place.acts.drop === 1 ? place.acts.on : null;
          if (on && on !== before) { at.push(bar - DROP - place.acts.stood * Q.bps / 4); before = on; }
          if (Q.drop.on) most[level] = Math.max(most[level] ?? 0, word === 'arches' ? place.pose[K.ring] : place.pose[K.gap]);
        },
      });
      const every = (SCORE.turn / 4) * (level < 1 ? 2 : 1);
      for (let i = 1; i < at.length; i++) assert.ok(Math.abs(at[i] - at[i - 1] - every) < 0.08, `${word}: an act stays ${every} bars (${(at[i] - at[i - 1]).toFixed(2)})`);
      assert.ok(at.length >= 7, `${word}: ${at.length} acts`);
    }
    assert.ok(most[0.5] > 0.4 && most[0.5] < 0.62 * most[1], `${word}: Calm goes half as far (${most[0.5].toFixed(2)} of ${most[1].toFixed(2)})`);
  }
});

// ------------------------------------------------------------------ how far a visit's own change goes
ok('a_small_change_of_the_music_takes_some_arches_and_a_big_one_all', () => {
  const { cellForm, held } = plays.arches;
  const { NAVE, RUIN, ARENA, SUNK } = plans.arches;
  const cells = seeds(400).map((v) => ((v * 13.7) % 1 + 1) % 1);
  const gone = (P, form, far) => cells.filter((own) => cellForm(P, own, form, far) > 0.99).length / cells.length;
  const pair = { pair: [NAVE, RUIN], sink: 12 };
  const [some, more, all] = [gone(pair, 1, TURN.least), gone(pair, 1, 0.7), gone(pair, 1, 1)];
  console.log(`   of a nave ${(some * 100).toFixed(0)} % of the arches fall with a small change of the music, ${(more * 100).toFixed(0)} % with a middling, ${(all * 100).toFixed(0)} % with a big one`);
  assert.ok(some > 0.3 && some < 0.5 && more > some + 0.15 && all === 1);
  for (const own of cells) for (const far of [TURN.least, 0.7, 1]) {
    let was = 0;
    for (let form = 0; form <= 1.0001; form += 0.02) {
      const now = cellForm(pair, own, form, form < 0.5 ? TURN.least : far);
      assert.ok(now >= was - 1e-9 && now - was < 0.05, `it only goes on, and evenly (${was} to ${now})`);
      was = now;
    }
  }
  assert.equal(gone({ pair: [NAVE, SUNK], sink: 12 }, 1, TURN.least), 1, 'the water takes them all');
  for (const pairs of [[NAVE, SUNK], [NAVE, ARENA], [SUNK, NAVE], [ARENA, RUIN]]) {
    const P = { pair: pairs, sink: 12 };
    assert.deepEqual(held(P, 0, TURN.least).map(Math.abs), [0, 0], 'nothing is held back at the start');
    assert.deepEqual(held(P, 1, 1).map(Math.abs), [0, 0], 'nor when all of it goes');
  }
  assert.ok(held({ pair: [NAVE, SUNK], sink: 12 }, 1, TURN.least)[0] > 5, 'with a small change the water rises less');
  assert.ok(held({ pair: [NAVE, ARENA], sink: 12 }, 1, TURN.least)[1] < -4, 'and a theatre stands lower');
});

ok('a_small_change_brings_less_of_the_clouds_second_build', () => {
  const { FORMS, lacking } = plans.clouds;
  const words = Object.keys(FORMS);
  for (let b = 0; b < words.length; b++) {
    const P = { pair: [(b + 1) % 4, b] };
    const at = (form, far) => lacking(P, { form, far });
    for (const form of [0, 0.5, 1]) assert.deepEqual(at(form, 1), [0, 0, 0, 0], `all of the ${words[b]} come with a big change`);
    assert.deepEqual(at(0, TURN.least), [0, 0, 0, 0]);
    const small = at(1, TURN.least);
    assert.ok(small[b] > 0 && small.every((v, i) => i === b || v === 0), `less of the ${words[b]} with a small one`);
    for (let form = 0; form < 1; form += 0.02) assert.ok(at(form + 0.02, TURN.least)[b] - at(form, TURN.least)[b] < 0.03 * small[b], 'evenly');
  }
});

// ------------------------------------------------------------------ in the page's own runtime
for (const [word, form] of [['arches', 'nave-ruin'], ['arches', 'sunk-arena'], ['clouds', 'peaks-torn'], ['clouds', 'towers-whirl']]) {
  ok(`${word}_${form}_flown_through_its_parts_and_its_change`, () => {
    // (in a process of its own: a page's modules read its address once, when they are loaded)
    const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, ACTS_SCENE: `${word},${form}` }, encoding: 'utf8', timeout: 900000 });
    assert.equal(run.status, 0, run.stderr.split('\n').slice(0, 14).join('\n'));
    process.stdout.write(run.stdout);
  });
}

assert.ok(n > 0, 'no such case');
console.log(`voidgarden-forms1.mjs: ${n} ok`);

/** A place flown through the parts, the acts and the visit's change: no material is made again, no stone and no cloud comes to the camera, the flight
 * keeps over what is drawn and goes evenly, and every corner has a place. */
async function inAPage(word, form) {
  const { sceneOf } = await import('./fixtures/land-scene.mjs');
  const { createSoftGl } = await import('./fixtures/soft-gl.mjs');
  let search = `?vg-debug=form:${form}`;
  Object.defineProperty(globalThis, 'location', { configurable: true, get: () => ({ search }), set: (x) => { search = `${x.search},form:${form}`; } });
  const scene = await sceneOf(word, 8);
  const { ctx, worlds, T, S } = scene;
  const { land } = worlds.module.probe();
  const mine = () => ctx.scene.children.filter((o) => o.material?.name?.startsWith('land-'));
  const keys = () => mine().map((o) => [o.uuid, o.material.uuid, o.material.version, o.material.customProgramCacheKey()].join());
  const held = { part: 'groove' };
  const step = worlds.update;
  worlds.update = (frame) => step.call(worlds, { ...frame, vj: { part: held.part, partHeld: true, level: 1 }, u: { ...frame.u, loud: 0.6 } });
  let least = Infinity;
  let what = '';
  let gap = -Infinity;
  let over = Infinity;
  let overWhat = '';
  let steepest = 0;
  const acts = new Set();
  let first = keys();
  const look = (here) => {
    const { P, s } = worlds.module.probe();
    ctx.scene.updateMatrixWorld(true);
    ctx.camera.updateMatrixWorld(true);
    const gl = createSoftGl({ T, S, width: 64, height: 36 });
    const { x, y, z } = ctx.camera.position;
    for (const mesh of mine()) {
      if (mesh.material.transparent && !mesh.material.name.includes('water')) continue;
      const D = gl.vertices(mesh, ctx.camera, ctx.scene);
      const vary = D.prog.vs.outs.find((o) => /At$/.test(o.name));
      for (let i = 0; i < D.n * D.inst; i++) {
        const o = i * D.stride + 4 + vary.at;
        const [px, py, pz] = [D.out[o], D.out[o + 1], D.out[o + 2]];
        assert.ok(Number.isFinite(px + py + pz), `${here}: every corner of ${mesh.material.name} has a place`);
        const d = Math.hypot(px - x, py - y, pz - z);
        if (d < least) { least = d; what = `${mesh.material.name} in ${here}`; }
        // (nothing of the arches in the lane ahead, as high as the flight goes)
        if (word === 'arches' && py > 3 && pz < z && pz > z - 170 && Math.abs(px - P.line(pz)) < 2.5 && py < over) { over = py; overWhat = `${mesh.material.name} hangs over the lane in ${here}, ${(z - pz).toFixed(0)} ahead and ${py.toFixed(1)} up`; }
        if (mesh.material.name === 'land-cloud' && Math.hypot(px - x, pz - z) < 8) gap = Math.max(gap, py - Math.max(0, land.height(P, s, px, pz)));
      }
    }
  };
  /** The score's number `key` stands at `v` until what comes back is called. */
  const hold = (key, v) => {
    Object.defineProperty(ctx.score, key, { configurable: true, enumerable: true, get: () => v, set() {} });
    return () => Object.defineProperty(ctx.score, key, { configurable: true, enumerable: true, writable: true, value: v });
  };
  const during = (part_, seconds) => {
    held.part = part_;
    let was = null;
    scene.fly(seconds, {
      each: (rig, t, frame) => {
        const { P, s } = worlds.module.probe();
        const { x, y, z } = frame.cam;
        const h = land.height(P, s, x, z);
        assert.ok(Number.isFinite(h) && y > h + 0.2, `${part_}: the camera at ${y.toFixed(1)} is over the ground at ${h.toFixed(1)}`);
        if (was) steepest = Math.max(steepest, Math.abs(y - was) * 30);
        was = y;
      },
    });
    const { P } = worlds.module.probe();
    const here = P.play.acts.drop > 0 ? P.play.acts.on : part_;
    acts.add(here);
    assert.deepEqual(keys(), first, `no material is made again in ${here}`);
    look(`${here} (${ctx.score.form.toFixed(2)} of the way)`);
  };
  for (const seed of process.env.LANDS_FULL ? [8, 21, 34] : [8]) {
    scene.build(seed);
    first = keys();
    during('groove', 1.5);
    during('build', 5);
    for (let i = 0; i < 5; i++) during('drop', i ? 1.94 : 2.3);
    during('break', 2);
    // the visit's change, in a groove, a drop and at the very end of a build
    for (const [way, part_, build] of [[0.35, 'groove', 0], [0.7, 'drop', 0], [1, 'build', 1]]) {
      ctx.score.far = 0.5;
      const free = [hold('form', way), ...(build ? [hold('build', build)] : [])];
      during(part_, build ? 2.5 : 1.2);
      for (const let_ of free) let_();
    }
  }
  console.log(`   ${word} ${form}: ${[...acts].join(', ')}; the nearest ${least.toFixed(1)} from the camera (${what}), ${word === 'clouds' ? `the cloud drawn at most ${gap.toFixed(2)} over what the flight reads, ` : `${overWhat}, `}${steepest.toFixed(1)} units a second up or down`);
  assert.ok(acts.size >= 6, [...acts].join());
  if (word === 'arches') assert.ok(over > worlds.module.flight(ctx.terrain).altMax, overWhat);
  assert.ok(least > 1.5, `the nearest is ${least.toFixed(1)} from the camera: ${what}`);
  // (the flight reads the cloud 1.6 over what is drawn: heads that the coarse sheet leaves out)
  if (word === 'clouds') assert.ok(gap < -1.5, `the cloud drawn comes to ${gap.toFixed(2)} of what the flight reads`);
  assert.ok(steepest < 24, `it goes ${steepest.toFixed(1)} units a second up or down`);
}
