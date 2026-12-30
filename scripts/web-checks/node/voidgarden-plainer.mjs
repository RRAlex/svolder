/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Three plain things of the drawn places, in plain node: the great lute has three forms and none of them a harp, the way through its bridges is a
// round gate, and the pattern of a drop turns every 4 beats while the music is loud and dense and every 8 while it is calm, always on a bar's one.

import { strict as assert } from 'node:assert';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { cases, n } from './tally.mjs';

const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const { okLater: ok } = cases(process.argv[2]);

const { FORMS, SIZES } = await import(`${VG}proto/lute-forms.js`);
const { pairOf } = await import(`${VG}proto/forms.js`);
const { MEASURES } = await import(`${VG}proto/mood.js`);
const { SCORE, createScore, figureAt } = await import(`${VG}proto/score.js`);
const { createActs } = await import(`${VG}proto/act-row.js`);
const { mulberry } = await import(`${VG}rng.js`);

// ---- the forms ----

await ok('no_harp_is_left_in_the_theme', () => {
  assert.deepEqual(Object.keys(FORMS), ['lute', 'viol', 'wires']);
  assert.ok(!Object.keys(SIZES).some((k) => /^harp/i.test(k)), 'no size of one');
  assert.ok(!existsSync(new URL(`${VG}proto/lute-harp.js`)), 'its file is gone');
  for (const dir of ['proto/', 'vj/', 'layers/']) for (const file of readdirSync(new URL(`${VG}${dir}`))) {
    if (!file.endsWith('.js')) continue;
    const at = /(?<![sS])harp/i.exec(readFileSync(new URL(`${VG}${dir}${file}`), 'utf8'));
    assert.equal(at, null, `${dir}${file}`);
  }
});

const moodOf = (o) => ({ ...Object.fromEntries(MEASURES.map((m) => [m, 0.5])), ...o });
const first = (mood, seed) => pairOf({ name: 'instrument', forms: FORMS }, seed, mood, null).names[0];

await ok('over_many_songs_each_form_comes_and_none_has_more_than_half_of_the_visits', () => {
  for (const [kind, lo, wide] of [['any song', 0, 1], ['songs near the middle', 0.25, 0.5]]) {
    const random = mulberry(7);
    const count = { lute: 0, viol: 0, wires: 0 };
    const tuneful = { lute: 0, viol: 0, wires: 0 };
    for (let song = 0; song < 4000; song++) {
      const mood = moodOf(Object.fromEntries(MEASURES.map((m) => [m, lo + wide * random()])));
      const got = first(mood, song);
      count[got] += 1 / 4000;
      tuneful[first({ ...mood, tune: 0.9 }, song)] += 1 / 4000;
    }
    for (const [form, share] of Object.entries(count)) assert.ok(share > 0.18 && share <= 0.5, `${kind}: ${form} ${(100 * share).toFixed(0)} %`);
    for (const [form, share] of Object.entries(tuneful)) assert.ok(share <= 0.5, `${kind} with a clear tune: ${form} ${(100 * share).toFixed(0)} %`);
    assert.ok(tuneful.viol + tuneful.wires > 0.6 && tuneful.viol + tuneful.wires > count.viol + count.wires, `${kind}: a clear tune brings cables or cellos (${JSON.stringify(tuneful)})`);
    console.log(`   ${kind}: ${JSON.stringify(Object.fromEntries(Object.entries(count).map(([k, v]) => [k, +v.toFixed(2)])))}, with a clear tune ${JSON.stringify(Object.fromEntries(Object.entries(tuneful).map(([k, v]) => [k, +v.toFixed(2)])))}`);
  }
});

await ok('a_clear_tune_brings_the_cables_or_the_cellos_by_what_else_is_heard', () => {
  for (let seed = 0; seed < 20; seed++) {
    assert.equal(first(moodOf({ tune: 0.9, dense: 0.2, loud: 0.3, hum: 0.3, tempo: 0.5 }), seed), 'wires', 'a tune over sparse, soft music');
    assert.equal(first(moodOf({ tune: 0.9, dense: 0.5, loud: 0.45, hum: 0.85, tempo: 0.3 }), seed), 'viol', 'a tune over a held low voice');
  }
});

// ---- the gate ----

const T = await import(`${VG}vendor/three.webgpu.js`);
const { plateOf } = await import(`${VG}proto/lute-wires.js`);

await ok('the_way_goes_through_a_round_gate_a_little_wider_than_high', () => {
  const { plate, gate } = plateOf(T);
  assert.equal(plate.holes.length, 1, 'one opening and no other cut');
  const points = plate.holes[0].getPoints();
  const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
  const [wide, high] = [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
  assert.ok(wide / high > 1.08 && wide / high < 1.3, `${wide.toFixed(1)} by ${high.toFixed(1)}`);
  assert.ok(Math.abs(wide - 28.8) < 1.5 && Math.abs(high - 24) < 1.5, `about as large as before: ${wide.toFixed(1)} by ${high.toFixed(1)}`);
  // an oval: every point of it on one
  const [cx, cy] = [(Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2];
  for (const p of points) assert.ok(Math.abs(((p.x - cx) / (wide / 2)) ** 2 + ((p.y - cy) / (high / 2)) ** 2 - 1) < 0.03, `${p.x.toFixed(1)}, ${p.y.toFixed(1)}`);
  assert.ok(gate.every(([x]) => x >= -1e-6) && gate[0][1] > gate.at(-1)[1], 'its right half, from the top down');
});

await ok('the_bridge_round_the_gate_is_wood_all_the_way_and_has_no_curls', () => {
  const { plate } = plateOf(T);
  const rim = plate.getPoints().filter((p) => p.x >= 0);
  const hole = plate.holes[0].getPoints().filter((p) => p.x >= 0);
  for (const p of hole) {
    const near = Math.min(...rim.map((q) => Math.hypot(p.x - q.x, p.y - q.y)));
    assert.ok(near >= 1.6, `${near.toFixed(1)} of wood at ${p.x.toFixed(1)}, ${p.y.toFixed(1)}`);
  }
  // from the crown to the foot the side goes in once and out once: nothing rolls back on itself
  const side = rim.filter((p) => p.y < 10 && p.y > -30 && p.x > 15);
  side.sort((a, b) => b.y - a.y);
  let turns = 0;
  let way = 0;
  for (let i = 1; i < side.length; i++) {
    const d = Math.sign(Math.round((side[i].x - side[i - 1].x) * 50));
    if (d && way && d !== way) turns++;
    if (d) way = d;
  }
  assert.ok(turns <= 1, `${turns} turns in its side`);
});

// ---- the turn of the pattern ----

const BPS = 2;
/** A song in plain frames, told bar by bar by `parts`: `[bars, how]` with `how` one of the kinds below. */
const KINDS = {
  full: { loud: 0.7, kick: [0, 1, 2, 3], snare: [1, 3], hat: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5] },
  sparse: { loud: 0.35, kick: [0], snare: [2], hat: [] },
  none: { loud: 0.12, kick: [], snare: [], hat: [] },
};
function play(parts, each, { word = () => null, level = 1 } = {}) {
  const Q = createScore();
  const bars = parts.flatMap(([many, how]) => Array(many).fill(how));
  const dt = 1 / 60;
  let was = 0;
  for (let f = 0; f * dt * BPS < bars.length * 4; f++) {
    const t = f * dt;
    const pos = t * BPS;
    const bar = Math.floor(pos / 4);
    const kind = KINDS[bars[bar]];
    const events = [];
    for (const type of ['kick', 'snare', 'hat']) for (const at of kind[type]) { const q = bar * 4 + at; if (q >= was - 1e-9 && q < pos - 1e-9) events.push({ type, amp: 1 }); }
    was = pos;
    const part = word(bar) ?? 'groove';
    Q.step({
      dt, u: { time: t, loud: kind.loud, light: 1 }, events, cues: {}, live: { raw: { loud: kind.loud } },
      director: { time: t, bpm: BPS * 60, beat: pos, beatIn: (Math.floor(pos) + 1 - pos) / BPS, section: part },
      vj: { part, partHeld: word(bar) !== null, level },
    });
    each?.(Q, pos, bar);
  }
  return Q;
}
const turnsOf = (parts, o) => {
  const changes = [];
  const at = [];
  let was = null;
  play(parts, (Q, pos, bar) => {
    if (was !== null && Q.turn !== was) changes.push([Q.pos, Q.turn]);
    was = Q.turn;
    at[bar] = Q.turn;
  }, o);
  return { at, changes };
};

await ok('loud_and_dense_turns_every_4_beats_calm_every_8', () => {
  assert.deepEqual([SCORE.turn, SCORE.calm], [4, 8]);
  const { at, changes } = turnsOf([[12, 'full'], [12, 'sparse'], [12, 'full'], [12, 'none']]);
  assert.deepEqual([at[11], at[23], at[35], at[47]], [4, 8, 4, 8]);
  for (const [pos] of changes) assert.ok(mod(pos, 4) < 0.1 || mod(pos, 4) > 3.9, `on a bar line, not at ${pos.toFixed(2)}`);
});
function mod(a, m) { return ((a % m) + m) % m; }

await ok('a_bar_of_the_other_kind_does_not_flip_it', () => {
  const { at } = turnsOf([[12, 'full'], ...Array(8).fill([[1, 'sparse'], [1, 'full']]).flat()]);
  assert.ok(at.slice(8).every((t) => t === 4), at.join(''));
});

await ok('a_build_turns_every_4_beats_on_the_next_bar', () => {
  const { at } = turnsOf([[12, 'sparse'], [8, 'sparse']], { word: (bar) => (bar >= 12 ? 'build' : null) });
  assert.equal(at[11], 8);
  assert.equal(at[13], 4);
});

/** The figures of a drop that falls on bar `on` of a song told by `parts`: `[beats since the hit, number]` as each begins. */
function figures(parts, on, o) {
  const seen = [];
  const acts = createActs({ seed: 3, calls: { a: { loud: 1 }, b: { bright: 1 }, c: { bass: 1 }, d: { tune: 1 } } });
  let no = null;
  play(parts, (Q) => {
    acts.step(Q);
    if (!Q.drop.on) return;
    const f = Q.level < 1 ? Q.drop.slow : Q.drop.figure;
    if (f.n !== no) { seen.push([Q.pos - Q.drop.pos, f.n, f.len]); no = f.n; }
  }, { word: (bar) => (bar >= on ? 'drop' : null), ...o });
  return seen;
}

await ok('a_drop_never_waits_and_turns_every_4_beats_while_it_is_loud', () => {
  const got = figures([[8, 'none'], [12, 'full']], 8);
  assert.ok(got[0][0] < 0.1 && got[0][2] === 4, 'its first figure begins on the hit and stays 4 beats');
  assert.deepEqual(got.map(([, , len]) => len), got.map(() => 4));
  got.forEach(([at, number], i) => { assert.equal(number, i); assert.ok(Math.abs(at - i * 4) < 0.1, `${at}`); });
});

await ok('a_drop_that_goes_sparse_turns_every_8_and_every_4_again_from_a_bar_line', () => {
  const got = figures([[8, 'full'], [4, 'full'], [6, 'sparse'], [4, 'full']], 8);
  const lens = got.map(([, , len]) => len);
  assert.ok(lens.includes(8), lens.join(' '));
  assert.equal(lens.at(-1), 4);
  for (const [at] of got) assert.ok(Math.abs(at - Math.round(at / 4) * 4) < 0.1, `on a bar line: ${at}`);
});

await ok('calm_doubles_each_figure', () => {
  const got = figures([[8, 'full'], [8, 'full']], 8, { level: 0.5 });
  got.forEach(([at, number]) => assert.ok(Math.abs(at - number * 8) < 0.1, `${at} ${number}`));
});

await ok('a_song_without_a_score_of_its_own_turns_every_4_beats', () => {
  const song = { turn: undefined, drop: { pos: 0 } };
  assert.deepEqual(figureAt(song, 9), { n: 2, b: 1, len: 4 });
  assert.deepEqual(figureAt(song, 9, true), { n: 1, b: 1, len: 8 });
  assert.deepEqual(figureAt({ turn: 8, drop: { figure: { n: 2, at: 8, len: 4 } } }, 21), { n: 4, b: 1, len: 8 });
});

console.log(`voidgarden-plainer.mjs: ${n} ok`);
