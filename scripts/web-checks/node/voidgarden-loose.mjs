/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for what flies between the bookshelves (themes/voidgarden/proto/loose-plan.js): the winged books, the ribbons of ink and the
// pages, one at a time, by the song.
// Run: node voidgarden-loose.mjs [part of a case's name].
import assert from 'node:assert/strict';
import { cases, n } from './tally.mjs';
import { heardSong } from './fixtures/heard-song.mjs';

const { FIGURES, LOOSE, callOf, createLoose, placeIn } = await import('../../../bins/svolderd/web/themes/voidgarden/proto/loose-plan.js');

const { ok } = cases(process.argv[2]);

const QUICK = { dense: 0.8, tempo: 0.8, bright: 0.7, bass: 0.4, tune: 0.3, hum: 0.3, loud: 0.7 };
const DEEP = { dense: 0.3, tempo: 0.3, bright: 0.3, bass: 0.9, tune: 0.7, hum: 0.8, loud: 0.5 };
const DT = 1 / 60;

/** Plays `parts` (`[part, beats, more]`) at two beats a second; `each(loose, song, t)` after every step. */
function play(parts, { mood = QUICK, seed = 3, each = null, lent = () => false } = {}) {
  const loose = createLoose({ seed });
  const { lately, side, tune, kicks, hats } = heardSong(mood);
  const song = { part: 'groove', pos: 0, bps: 2, beat: 1, build: 0, rest: 0, mood, lately, side, tune, kicks, hats, quiet: false, run: 1, snares: [], drop: { no: 0, on: false, pos: 0, age: 99 } };
  let start = 0;
  for (const [part, beats, more = {}] of parts) {
    if (part === 'drop') song.drop = { no: song.drop.no + 1, on: true, pos: start, age: 0 };
    else song.drop.on = false;
    Object.assign(song, { part, rest: part === 'break' ? 1 : 0 }, more);
    for (let i = 0; i < Math.round(beats * 30); i++) {
      song.pos = start + i / 30;
      song.build = part === 'build' ? i / (beats * 30) : 0;
      loose.step(DT, song, lent(song));
      each?.(loose, song, part);
    }
    start += beats;
  }
  return loose;
}
const names = (parts, how = {}) => {
  const out = [];
  play(parts, { ...how, each: (l) => { if (out.at(-1) !== l.name) out.push(l.name); } });
  return out;
};

ok('a_quick_bright_song_has_the_books_and_one_on_its_bass_and_tune_the_ink_whatever_the_seed', () => {
  assert.ok(callOf(QUICK) > LOOSE.tie && callOf(DEEP) < -LOOSE.tie);
  for (let seed = 0; seed < 20; seed++) {
    assert.deepEqual(names([['groove', 8]], { seed }), ['wings']);
    assert.deepEqual(names([['groove', 8]], { seed, mood: DEEP }), ['ink']);
  }
  const even = new Set(Array.from({ length: 30 }, (_, seed) => names([['groove', 8]], { seed, mood: { ...QUICK, dense: 0.35, tempo: 0.35, bright: 0.3 } })[0]));
  assert.deepEqual([...even].sort(), ['ink', 'wings'], 'two that fit equally well: the seed decides');
});

ok('after_sixteen_bars_the_other_one_has_its_turn_on_a_bar_s_one', () => {
  const at = [];
  play([['groove', 150]], { each: (l, s) => { if (at.at(-1)?.[0] !== l.name) at.push([l.name, s.pos]); } });
  assert.deepEqual(at.map(([k]) => k), ['wings', 'ink', 'wings']);
  assert.deepEqual(at.slice(1).map(([, p]) => Math.floor(p)), [64, 128]);
});

ok('a_build_has_the_ink_which_winds_closer_and_faster_and_the_drop_the_books', () => {
  const tight = []; const turned = [];
  let was = null;
  const seen = [];
  play([['groove', 16], ['build', 32], ['drop', 32], ['groove', 8]], { each: (l, s, part) => {
    if (seen.at(-1) !== `${part}:${l.name}`) seen.push(`${part}:${l.name}`);
    if (part === 'build') { tight.push(l.ink.tight); if (was !== null) turned.push(((l.ink.turn - was + 9) % (Math.PI * 2) + Math.PI * 2 - 9) % (Math.PI * 2)); }
    was = l.ink.turn;
  } });
  assert.deepEqual(seen, ['groove:wings', 'build:ink', 'drop:wings', 'groove:wings']);
  for (let i = 1; i < tight.length; i++) assert.ok(tight[i] >= tight[i - 1] - 1e-9);
  assert.ok(tight.at(-1) > 0.85);
  assert.ok(turned.at(-1) > turned[10] * 3, 'faster at its end');
});

ok('one_thing_at_a_time_the_next_comes_when_the_last_is_half_gone', () => {
  let most = 0;
  play([['groove', 80], ['build', 16], ['drop', 16], ['break', 16], ['groove', 16], ['break', 8], ['groove', 8], ['break', 8]], { each: (l) => {
    const sum = l.k.wings + l.k.ink + l.k.pages;
    most = Math.max(most, sum);
    for (const v of Object.values(l.k)) assert.ok(v >= 0 && v <= 1);
  } });
  assert.ok(most <= 1.13, `no two full at a time (${most.toFixed(2)})`);
});

ok('the_pages_are_a_rare_guest_of_every_third_break', () => {
  const song = [];
  for (let i = 0; i < 6; i++) song.push(['groove', 32], ['break', 16]);
  let pages = 0; let all = 0;
  const breaks = [];
  play(song, { each: (l, s, part) => { all++; if (l.name === 'pages') pages++; if (part === 'break' && breaks.at(-1)?.[1] !== Math.floor(s.pos / 48)) breaks.push([l.name, Math.floor(s.pos / 48)]); } });
  assert.deepEqual(breaks.map(([k]) => k === 'pages'), [false, false, true, false, false, true]);
  assert.ok(pages / all < 0.15, `${((100 * pages) / all).toFixed(0)} % of the time`);
  const l = names([['groove', 32], ['break', 16], ['groove', 16]]);
  assert.notEqual(l[0], l[1], 'a break has what was not on before it');
});

ok('the_books_stand_in_another_figure_on_each_of_a_drop_s_first_four_beats_and_then_on_each_bar', () => {
  const on = [];
  play([['build', 16], ['drop', 20]], { each: (l, s, part) => { if (part === 'drop' && on.at(-1)?.[0] !== l.figure) on.push([l.figure, s.pos - 16]); } });
  assert.ok(new Set(on.slice(0, 4).map(([k]) => k)).size >= 3 && new Set(on.map(([k]) => k)).size === FIGURES.length, on.map(([k]) => k).join());
  assert.equal(on[0][0], 'wheels', 'the one that many hits and a quick song call for is the first');
  assert.deepEqual(on.map(([, p]) => Math.round(p * 30) / 30).slice(0, 7), [0, 1, 2, 3, 4, 8, 12]);
  // each figure is another picture: the books' places differ by more than their own size on the average
  const p = [0, 0, 0]; const q = [0, 0, 0];
  for (let f = 0; f < 4; f++) {
    let sum = 0;
    for (let i = 0; i < LOOSE.books; i++) {
      placeIn(FIGURES[f], i, LOOSE.books, 0, p); placeIn(FIGURES[(f + 1) % 4], i, LOOSE.books, 0, q);
      sum += Math.hypot(p[1] * Math.cos(p[0]) - q[1] * Math.cos(q[0]), p[1] * Math.sin(p[0]) - q[1] * Math.sin(q[0]), (p[2] - q[2]) * 0.3);
    }
    assert.ok(sum / LOOSE.books > 2.5, `${FIGURES[f]}: ${sum / LOOSE.books}`);
  }
});

ok('a_figure_is_there_before_the_beat_is_over', () => {
  const p = [0, 0, 0];
  let checked = 0;
  play([['groove', 16], ['drop', 20]], { each: (l, s, part) => {
    const b = s.pos - 16;
    if (part !== 'drop' || b < 1 || Math.abs((b % 1) - 0.8) > 0.017) return;
    let off = 0;
    for (let i = 0; i < l.count; i++) {
      placeIn(l.figure, i, l.count, Math.floor(s.pos) + 1, p);
      off += Math.hypot(l.a[i * 4 + 1] - p[1], (l.a[i * 4 + 2] - p[2]) * 0.3);
    }
    assert.ok(off / l.count < 0.9, `beat ${b.toFixed(1)}, ${l.figure}: ${(off / l.count).toFixed(2)} off`);
    checked++;
  } });
  assert.ok(checked > 10);
});

ok('while_something_else_has_the_drop_nothing_bursts', () => {
  const seen = new Set();
  play([['build', 16], ['drop', 16]], { lent: (s) => s.part === 'drop', each: (l, s, part) => { if (part === 'drop') { seen.add(l.name); assert.equal(l.figure, null); } } });
  assert.deepEqual([...seen], ['ink']);
});

ok('a_book_comes_from_its_shelf_and_none_is_seen_to_jump', () => {
  let before = null;
  play([['build', 16], ['groove', 40], ['drop', 24], ['break', 16]], { each: (l, s) => {
    const now = Array.from(l.a);
    if (before) {
      for (let i = 0; i < l.count; i++) {
        const [a0, r0, d0, s0] = before.slice(i * 4, i * 4 + 4); const [a1, r1, d1, s1] = now.slice(i * 4, i * 4 + 4);
        if (s0 < 0.02 && s1 < 0.02) continue;
        const way = Math.hypot(r0 * Math.cos(a0) - r1 * Math.cos(a1), r0 * Math.sin(a0) - r1 * Math.sin(a1), d0 - d1);
        assert.ok(way < 5 && Math.abs(s0 - s1) < 0.2, `book ${i} at ${s.pos.toFixed(2)}: ${way.toFixed(2)} units, size ${s0.toFixed(2)} to ${s1.toFixed(2)}`);
      }
    }
    for (let i = 0; i < l.count; i++) if (l.b[i * 4 + 3] < 0.05) assert.ok(l.a[i * 4 + 3] <= 0.05, 'on its shelf it does not show');
    before = now;
  } });
});

ok('no_book_flies_through_the_camera_s_place', () => {
  play([['groove', 60], ['drop', 40]], { each: (l) => {
    for (let i = 0; i < l.count; i++) if (l.a[i * 4 + 3] > 0.3) assert.ok(l.a[i * 4 + 1] > 3.6 || l.a[i * 4 + 2] > 8, `${l.a[i * 4 + 1]} from the middle`);
  } });
});

ok('a_snare_turns_every_third_book_once_about_its_own_way', () => {
  const snares = [];
  const turned = new Set();
  play([['groove', 12]], { each: (l, s) => {
    const beat = Math.floor(s.pos);
    s.snares = beat >= 4 ? [{ n: 1, age: (s.pos - 4) / 2 }] : [{ n: 0, age: s.pos / 2 }];
    if (s.pos > 4.2 && s.pos < 4.8) for (let i = 0; i < l.count; i++) if (l.b[i * 4 + 2] > 0.1 && l.b[i * 4 + 2] < 6.2) turned.add(i);
    if (s.pos > 7) for (let i = 0; i < l.count; i++) assert.ok(Math.abs(l.b[i * 4 + 2] - Math.PI * 2) < 1e-6, 'and rests');
  } });
  assert.equal(turned.size, LOOSE.books / 3, snares.join());
});

ok('the_ink_comes_from_far_ahead_and_leaves_past_the_camera', () => {
  const come = []; const go = [];
  play([['groove', 8], ['build', 16], ['drop', 8]], { each: (l, s, part) => {
    if (part === 'build') come.push([l.ink.from, l.ink.to]);
    if (part === 'drop' && l.k.ink > 0) go.push([l.ink.from, l.ink.to]);
  } });
  assert.ok(come[2][0] > 0.95 && come[2][1] === 1);
  assert.equal(come.at(-1)[0], 0);
  for (let i = 1; i < come.length; i++) assert.ok(come[i][0] <= come[i - 1][0] + 1e-9);
  assert.ok(go.length > 5);
  for (let i = 1; i < go.length; i++) assert.ok(go[i][0] === 0 && go[i][1] <= go[i - 1][1] + 1e-9);
});

ok('still_shows_them_at_once_and_holds_every_number', () => {
  const l = createLoose({ seed: 5 });
  const song = { part: 'groove', pos: 7.3, bps: 2, beat: 1, build: 0, rest: 0, mood: QUICK, quiet: true, run: 1, snares: [], drop: { on: false } };
  l.step(0, song);
  assert.equal(l.k.wings, 1);
  assert.ok(Array.from({ length: l.count }, (_, i) => l.a[i * 4 + 3]).filter((v) => v > 0.5).length > l.count * 0.7);
  const was = JSON.stringify([Array.from(l.a), Array.from(l.b), l.ink]);
  for (let i = 0; i < 30; i++) l.step(DT, song);
  assert.equal(JSON.stringify([Array.from(l.a), Array.from(l.b), l.ink]), was);
});

ok('the_books_are_larger_in_a_drop_and_grow_and_shrink_without_a_jump', () => {
  let last = null;
  const seen = {};
  play([['groove', 16], ['drop', 32], ['groove', 32]], { each: (l, s, part) => {
    if (last !== null) assert.ok(Math.abs(l.big - last) < 0.08, `${part}: ${last} to ${l.big}`);
    last = l.big;
    seen[part] = Math.max(seen[part] ?? 0, l.big);
    if (part === 'drop' && s.pos > 17) assert.ok(l.big > 1.35, `a beat into the drop: ${l.big}`);
  } });
  assert.ok(Math.abs(last - 1) < 0.01, `at the end: ${last}`);
  assert.equal(play([['groove', 4], ['drop', 8]], { lent: () => true }).big, 1, 'none where something else has the drop');
});
ok('a_seed_makes_the_same_flight_twice_and_a_new_song_begins_anew', () => {
  const run = () => { const l = play([['groove', 20], ['drop', 10]]); return JSON.stringify([Array.from(l.a), l.ink]); };
  assert.equal(run(), run());
  const l = play([['groove', 70]]);
  const song = { part: 'groove', pos: 2, bps: 2, beat: 1, build: 0, rest: 0, mood: QUICK, quiet: false, run: 2, snares: [], drop: { on: false } };
  const name = l.name;
  for (let i = 0; i < 60; i++) { song.pos += DT * 2; l.step(DT, song); }
  assert.equal(l.name, name, 'the count began again: nothing changes at once');
});

console.log(`${n} ok`);
