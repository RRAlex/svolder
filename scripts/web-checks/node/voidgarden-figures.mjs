/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for which figure of a drop comes next in the drawn places (themes/voidgarden/proto/figures.js): the song picks it, the seed only parts those that
// fit nearly alike. By hand-made songs (fixtures/heard-song.mjs) for the rule, and by made-up songs through the real director, VJ and score for the places.
//   node voidgarden-figures.mjs [part of a case's name]   (it prints the table: place, figure, share over the songs)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cases, n } from './tally.mjs';
import { madeIn } from './fixtures/alloc-scan.mjs';
import { heardSong } from './fixtures/heard-song.mjs';
import { SONGS, part, playRhythm, songNamed, songOf } from './fixtures/rhythm-songs.mjs';

const V = '../../../bins/svolderd/web/themes/voidgarden/proto/';
const { CHOICE, HEARD, createChooser, hear, sideOf } = await import(`${V}figures.js`);
const { createScore, figureAt } = await import(`${V}score.js`);
const { ok } = cases(process.argv[2]);

/** The places: their file, the figure of the hit where it has one, and how one plays: `{ step(song), figure() }`. */
const row = (make, more) => ({ step: (Q) => make.step(Q, more), figure: () => (make.acts.drop >= 1 ? make.acts.on : null) });
const acts = (make) => ({ step: (Q) => make.step(Q, { z: -30 * Q.now, ref: -30 * Q.now }), figure: () => make.figure });
const PLACES = {
  waves: ['waves', 'fall', (m, s) => row(m.createPlay(s))],
  pipes: ['pipes-play', 'ring', (m, s) => row(m.createPlay(s), { bins: null, level: 0, silent: true })],
  grooves: ['grooves-play', 'down', (m, s) => row(m.createPlay(s))],
  garden: ['garden-play', 'rise', (m, s) => row(m.createPlay(s))],
  clouds: ['clouds-play', 'tear', (m, s) => row(m.createPlay(s))],
  whirl: ['whirl', 'mountain', (m, s) => row(m.createPlay(s, 1))],
  arches: ['arches-play', 'stand', (m, s) => row(m.createPlay(s))],
  sea: ['sea-play', 'burst', (m, s) => row(m.createPlay(s))],
  machine: ['kind-machine', 'bell', (m, s) => row(m.createPlay(s))],
  strokes: ['lute-play', null, (m, s) => acts(m.createLute({ seed: s }))],
  lights: ['cave-play', null, (m, s) => acts(m.createCave({ seed: s }))],
  water: ['stairs-play', null, (m, s) => { const p = m.createStairs({ seed: s }); return { step: (Q) => p.step(Q, Q.now * 0.5), figure: () => p.figure }; }],
  pages: ['library-pages', null, (m, s) => {
    const p = m.createPages({ seed: s });
    const kind = () => (m.FIGURES.includes(p.act?.kind) ? p.act.kind : null);
    return { step: (Q) => p.step(Q, { ref: 0, cam: [0, 0, 0], hero: [0, -2, -23], swing: 0, wide: 1.2, tall: 0.7, art: false }), figure: kind };
  }],
  books: ['loose-plan', null, (m, s) => { const p = m.createLoose({ seed: s }); return { step: (Q) => p.step(Q.held ? 0 : 1 / 60, Q), figure: () => p.figure }; }],
};
const NAMES = Object.keys(PLACES);
const files = {};
for (const name of NAMES) files[name] = await import(`${V}${PLACES[name][0]}.js`);
const callsOf = (name) => files[name].CALLS;
const chooserOf = (name, seed = 1) => createChooser({ name, seed, calls: callsOf(name), first: PLACES[name][1] });
/** The first `n` figures after the hit in the drop `no` of `song`. */
const first = (chooser, song, many, no = 1) => Array.from({ length: many }, (_, i) => chooser.of(song, no, i + 1).name);

ok('every_figure_says_which_music_calls_for_it', () => {
  for (const name of NAMES) {
    const calls = callsOf(name);
    const figures = files[name].FIGURES ?? files[name].FORMS;
    assert.deepEqual(Object.keys(calls).sort(), (Array.isArray(figures) ? [...figures] : Object.keys(figures)).sort(), `${name}: each figure and no other`);
    for (const [figure, by] of Object.entries(calls)) {
      assert.ok(Object.keys(by).length >= 2, `${name} ${figure}: two things to hear`);
      for (const [k, v] of Object.entries(by)) assert.ok(HEARD.includes(k) && v >= 0 && v <= 1, `${name} ${figure}: ${k} ${v}`);
    }
    assert.equal(new Set(Object.values(calls).map((by) => JSON.stringify(by))).size, Object.keys(calls).length, `${name}: no two alike`);
  }
});

ok('what_is_heard_is_what_is_played', () => {
  const at = (asks, more) => Object.fromEntries([...hear(heardSong(asks, more), 1, new Float64Array(HEARD.length))].map((v, i) => [HEARD[i], v]));
  for (const name of ['bass', 'bright', 'dense', 'loud', 'tempo', 'minor', 'tune', 'hum', 'kick', 'climb']) {
    for (const v of [0, 0.3, 1]) assert.ok(Math.abs(at({ [name]: v })[name] - v) < 0.02, `${name} ${v}: ${at({ [name]: v })[name]}`);
  }
  assert.equal(at({}).kick, 0.5, 'no drums: nobody leads');
  assert.deepEqual([at({ hats: 0 }).hats, at({ hats: 1 }).hats], [0, 1]);
  assert.ok(Math.abs(at({ hats: 0.5 }).hats - 0.5) < 0.07);
  // the hits of before the drop's own are not the drop's; one that is expected and did not come yet is none
  const song = heardSong({ hats: 1 });
  assert.ok(at({}, { hats: song.hats.map((h) => ({ ...h, known: false })) }).hats === 0, 'only what sounded');
  assert.ok(at({}, { drop: { ...song.drop, pos: 13 }, hats: song.hats.map((h) => ({ ...h, age: h.age + 2 })) }).hats === 0, 'only since the hit');
});

ok('its_own_music_calls_each_figure_and_one_thing_less_like_it_calls_another', () => {
  for (const name of NAMES) {
    for (const [figure, by] of Object.entries(callsOf(name))) {
      // (the figure of the hit has just been on: it comes back after two others, after one in a place with few)
      const k = PLACES[name][1] !== figure ? 0 : Object.keys(callsOf(name)).length > CHOICE.few ? 2 : 1;
      const start = (chooser) => { if (PLACES[name][1]) chooser.of(heardSong(), 1, 0); return chooser; };
      for (let seed = 1; seed <= 12; seed++) assert.equal(first(start(chooserOf(name, seed)), heardSong(by), 3)[k], figure, `${name}: ${figure} is called by ${JSON.stringify(by)} (seed ${seed})`);
      // two songs with one thing between them, both a little like another figure's music: the one has this figure, the other has not
      for (const m of Object.keys(by).filter((key) => key !== 'more')) {
        const parts = Object.values(callsOf(name)).some((other) => {
          const song = { ...Object.fromEntries(Object.entries(other).map(([key, v]) => [key, 0.5 + 0.4 * (v - 0.5) * 2])), ...by };
          return first(start(chooserOf(name)), heardSong(song), 3)[k] === figure && first(start(chooserOf(name)), heardSong({ ...song, [m]: 1 - by[m] }), 3)[k] !== figure;
        });
        assert.ok(parts, `${name}: ${figure} comes whatever ${m} is`);
      }
    }
  }
});

ok('a_song_that_grew_louder_or_softer_since_the_last_figure_is_heard', () => {
  const calls = { grows: { more: 1, loud: 0.5 }, falls: { more: 0, loud: 0.5 }, else: { tune: 1, dense: 1 } };
  for (const [loud, name] of [[0.2, 'grows'], [0.8, 'falls']]) {
    for (let seed = 1; seed <= 8; seed++) {
      const chooser = createChooser({ name: 'x', seed, calls });
      const before = chooser.of(heardSong({ loud, tune: 1, dense: 1 }), 1, 1).name;
      assert.equal(before, 'else');
      assert.equal(chooser.of(heardSong({ loud: 0.5 }), 1, 2).name, name);
    }
  }
});

ok('a_long_steady_song_shows_them_all_and_none_twice_running', () => {
  let worst = 0;
  for (const name of NAMES) {
    const names = Object.keys(callsOf(name));
    for (const asks of [{}, ...Object.values(callsOf(name))]) {
      const chooser = chooserOf(name);
      const song = heardSong(asks);
      const list = first(chooser, song, 120);
      list.forEach((x, i) => { if (i) assert.notEqual(x, list[i - 1], `${name}: twice running`); if (i > 1 && names.length > 4) assert.notEqual(x, list[i - 2], `${name}: every other one the same`); });
      for (const x of names) {
        const share = (list.filter((y) => y === x).length / list.length) * names.length;
        worst = Math.max(worst, share);
        assert.ok(share > 0.25 && share < 2.1, `${name} by ${JSON.stringify(asks)}: ${x} has ${share.toFixed(2)} times its part`);
        const at = list.map((y, i) => (y === x ? i : -1)).filter((i) => i >= 0);
        assert.ok(at[0] < 3 * names.length && at.every((i, j) => !j || i - at[j - 1] <= 3 * names.length), `${name}: ${x} is not left out for long`);
      }
    }
  }
  console.log(`   in a song that never changes the one that fits best comes ${worst.toFixed(2)} times its part at most`);
});

ok('what_was_chosen_stays_chosen', () => {
  for (const name of NAMES) {
    const loud = heardSong({ loud: 1, kick: 1 });
    const soft = heardSong({ tune: 1, dense: 0, bright: 1 });
    const chooser = chooserOf(name);
    const list = [];
    for (let i = 0; i < 9; i++) list.push(chooser.of(i % 2 ? loud : soft, 1, i + 1));
    const was = list.map((x) => `${x.name} ${x.way}`);
    // asked again, in any order and by another music: the same
    for (const i of [8, 3, 0, 5, 8]) { const x = chooser.of(i % 2 ? soft : loud, 1, i + 1); assert.equal(`${x.name} ${x.way}`, was[i], `${name}: figure ${i + 1}`); }
    // the next drop has its own, and the one before is still there
    first(chooser, loud, 6, 2);
    for (let i = 0; i < 9; i++) assert.equal(`${chooser.of(loud, 1, i + 1).name} ${chooser.of(loud, 1, i + 1).way}`, was[i]);
    // who joins in the middle has the one before it too, and it stays
    const late = chooserOf(name, 4);
    const now = late.of(loud, 7, 12).name;
    const before = late.of(soft, 7, 11).name;
    assert.notEqual(now, before);
    assert.deepEqual([late.of(soft, 7, 12).name, late.of(loud, 7, 11).name], [now, before]);
  }
});

ok('a_side_is_the_louder_one_then_the_low_or_the_high_then_the_seed', () => {
  assert.deepEqual([sideOf(heardSong({}, { side: -0.2 }), 1, 1), sideOf(heardSong({ bass: 1 }, { side: 0.2 }), 1, -1)], [-1, 1]);
  for (const tie of [-1, 1]) {
    assert.equal(sideOf(heardSong({ bass: 0.9, bright: 0.2 }), 1, tie), -1, 'deep: the low begins');
    assert.equal(sideOf(heardSong({ bass: 0.2, bright: 0.9 }), 1, tie), 1, 'bright: the high begins');
    assert.equal(sideOf(heardSong(), 1, tie), tie, 'neither: the seed');
  }
  const sides = new Set(Array.from({ length: 12 }, (_, seed) => createChooser({ name: 'x', seed, calls: callsOf('waves') }).of(heardSong(), 1, 1).way));
  assert.equal(sides.size, 2, 'and it says one for some and the other for others');
});

ok('asking_makes_nothing', () => {
  assert.deepEqual(madeIn(readFileSync(new URL(`${V}figures.js`, import.meta.url), 'utf8'), ['find', 'waited', 'fits', 'count', 'leaning']), []);
});

/** `song` to all the places at once, a set of them for every seed: `each({ t, Q, sets, frame })`; the rows of figures by seed and place. */
function play(song, { seeds = [1], each = null, level = 1 } = {}) {
  const Q = createScore();
  const sets = seeds.map(() => ({}));
  seeds.forEach((seed, i) => { for (const name of NAMES) sets[i][name] = { ...PLACES[name][2](files[name], seed), list: [] }; });
  const step = () => { for (const set of sets) for (const name of NAMES) set[name].step(Q); };
  playRhythm(song, {
    level,
    each({ t, dt, V: vj, rhythm, events, values, raw, director, harmony }) {
      const frame = { dt, u: { time: t, loud: values.loud, light: level }, director, vj, rhythm: rhythm.out, events, cues: {}, live: { raw, harmony } };
      Q.step(frame);
      step();
      if (Q.drop.on && !Q.held) {
        const at = `${Q.drop.no}:${figureAt(Q, Math.max(0, Q.pos - Q.drop.pos)).n}`;
        for (const set of sets) for (const name of NAMES) { const x = set[name]; const f = x.figure(); if (f && x.list.at(-1)?.f !== f) x.list.push({ f, at }); }
      }
      each?.({ t, Q, sets, frame, step });
    },
  });
  return sets;
}
const DROP = { kick: 'x...x...x...x...', snare: '....x.......x...', hat: '..x...x...x...x.' };
const songWith = (drums, more = {}) => songOf({
  bpm: 128, parts: [part('verse', 10, 0.13, drums), part('break', 4, 0.05, {}), part('build', 6, 0.08, { to: 0.16, kick: 'x...x...x...x...', snare: 'x.x.x.x.x.x.x.x.' }), part('drop', 20, 0.3, { ...drums, deep: 26, ...more })],
}, 'made');

ok('two_songs_that_differ_in_one_thing_have_other_figures_in_every_place', () => {
  // (the drums alone: the same song with the snare on two and four, and without it and the hats)
  const [a] = play(songWith(DROP));
  const [b] = play(songWith({ ...DROP, snare: '................', hat: '................' }));
  const line = (set, name) => set[name].list.map((x) => x.f).join(' ');
  for (const name of NAMES) {
    assert.ok(a[name].list.length >= 5, `${name}: ${line(a, name)}`);
    assert.notEqual(line(a, name), line(b, name), `${name} shows the same to both`);
  }
});

ok('two_visits_to_one_song_show_mostly_the_same_and_every_figure_has_its_share', () => {
  const seeds = [1, 2];
  const count = Object.fromEntries(NAMES.map((name) => [name, {}]));
  const same = { of: 0, as: 0 };
  for (const song of SONGS) {
    const sets = play(songNamed(song), { seeds });
    for (const name of NAMES) {
      const rows = sets.map((set) => new Map(set[name].list.map((x) => [x.at, x.f])));
      for (const [i, set] of sets.entries()) {
        for (const x of set[name].list) count[name][x.f] = (count[name][x.f] ?? 0) + 1;
        for (let j = 0; j < i; j++) for (const [at, f] of rows[i]) if (rows[j].has(at)) { same.of++; if (rows[j].get(at) === f) same.as++; }
      }
    }
  }
  for (const name of NAMES) {
    const names = Object.keys(callsOf(name));
    const all = Object.values(count[name]).reduce((a, b) => a + b, 0);
    console.log(`   ${name.padEnd(8)} ${names.map((x) => `${x} ${Math.round((100 * (count[name][x] ?? 0)) / all)}`).join('  ')}`);
    for (const x of names) assert.ok(((count[name][x] ?? 0) / all) * names.length > 0.25 && ((count[name][x] ?? 0) / all) * names.length < 2.1, `${name}: ${x} has ${count[name][x] ?? 0} of ${all}`);
  }
  console.log(`   two visits show the same figure ${Math.round((100 * same.as) / same.of)} % of the time`);
  assert.ok(same.as / same.of > 0.6, `${same.as} of ${same.of}`);
});

ok('held_time_and_time_that_runs_back_show_the_same_figures', () => {
  const song = songWith(DROP);
  const plain = play(song)[0];
  const seen = []; // `[time, figures]` of the last seconds
  let held = 0;
  const [set] = play(song, {
    each({ t, Q, sets: [own], frame, step }) {
      if (Q.held) return;
      const now = () => NAMES.map((name) => own[name].figure());
      seen.push([t, now()]);
      if (seen.length > 420) seen.shift();
      if (held || !Q.drop.on || Q.pos - Q.drop.pos < 26) return;
      held = t;
      const still = { ...frame, dt: 0, events: [] };
      for (let i = 0; i < 40; i++) { Q.step(still); step(); assert.deepEqual(now(), seen.at(-1)[1], 'held'); }
      // back through six seconds, three figures and more, and on again (the pages tell only their newest act; where they are at a moment voidgarden-plays.mjs looks at)
      for (const [at, was] of [...seen].reverse().filter((_, i) => i % 7 === 0 && i < 360)) { Q.step({ ...still, u: { ...frame.u, time: at } }); step(); now().forEach((f, i) => { if (NAMES[i] !== 'pages') assert.equal(f, was[i], `${NAMES[i]} ${(t - at).toFixed(1)} s back`); }); }
      Q.step(still); step();
      assert.deepEqual(now(), seen.at(-1)[1], 'and where it was');
    },
  });
  assert.ok(held > 0);
  for (const name of NAMES) assert.deepEqual(set[name].list, plain[name].list, `${name}: the figures after it are those of a song that was not held`);
});

console.log(`${n} ok`);
